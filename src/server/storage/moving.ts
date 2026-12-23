import type { LocalStorageDriver } from "./local";
import type { S3StorageDriver } from "./s3";
import type { ByteRange, StorageDriver, StoredFile } from "./types";
import { contentTypeFor } from "./content-type";

/** Copies that fail in a row before a pass gives up: the bucket has stopped answering. */
const GIVE_UP = 5;

export interface MoveReport {
  /** Files on the disk, and their total size. */
  files: number;
  bytes: number;
  /** Copied during this pass; the others were in the bucket already. */
  copied: number;
  /** Files that aren't safely in the bucket yet (0 = the copy is complete). */
  missing: number;
  /** Deletions the bucket hasn't confirmed yet. */
  undeleted: number;
  /** Files in the bucket that aren't on the disk (reported, never deleted: the disk could be the one at fault). */
  extra: number;
  /** The first problem met, if any. */
  problem: string | null;
}

/**
 * While files move from the server's disk to a bucket: the disk stays in charge (every file is
 * written there first and read from there) and the bucket is kept identical behind it. A bucket
 * that's down, or set up wrongly, therefore never affects customers.
 *
 * Changes reach the bucket one at a time, in order, and each copy reads the disk at its turn —
 * so a file deleted while it was waiting is never copied back.
 */
export class MovingStorageDriver implements StorageDriver {
  private last: Promise<unknown> = Promise.resolve();
  /** Deletions the bucket refused, to be repeated. Folders end with "/". */
  private undeleted = new Set<string>();

  constructor(
    private disk: LocalStorageDriver,
    private bucket: S3StorageDriver,
    private onProblem: (what: string, error: unknown) => void = () => {},
  ) {}

  private inTurn<T>(step: () => Promise<T>): Promise<T> {
    const turn = this.last.then(step);
    this.last = turn.catch(() => undefined);
    return turn;
  }

  /** Copy one file as it is on the disk now; false when it's gone. */
  private copy(key: string): Promise<boolean> {
    return this.inTurn(async () => {
      const data = await this.disk.get(key);
      if (!data) return false;
      await this.bucket.put(key, data, contentTypeFor(key));
      return true;
    });
  }

  private remove(target: string): Promise<void> {
    this.undeleted.add(target);
    return this.inTurn(async () => {
      if (target.endsWith("/")) await this.bucket.deletePrefix(target);
      else await this.bucket.delete(target);
      this.undeleted.delete(target);
    });
  }

  async put(key: string, data: Buffer) {
    await this.disk.put(key, data);
    // An older deletion still waiting to be repeated must not take the new file with it.
    this.undeleted.delete(key);
    this.copy(key).catch((e) => this.onProblem("copy", e));
  }

  // Never the bucket, even for a file that isn't on the disk: a slow bucket must not hold anyone up.
  get(key: string) {
    return this.disk.get(key);
  }

  open(key: string, range?: ByteRange) {
    return this.disk.open(key, range);
  }

  async delete(key: string) {
    await this.disk.delete(key);
    this.remove(key).catch((e) => this.onProblem("delete", e));
  }

  async deletePrefix(prefix: string) {
    await this.disk.deletePrefix(prefix);
    this.remove(`${prefix.replace(/\/$/, "")}/`).catch((e) => this.onProblem("delete", e));
  }

  list() {
    return this.disk.list();
  }

  /** Wait for the changes made so far to reach the bucket. */
  async settled() {
    await this.last;
  }

  /** Bring the bucket up to date: repeat refused deletions, copy what's missing, then count again. Safe to repeat. */
  async sync(): Promise<MoveReport> {
    let problem: string | null = null;
    const failed = (e: unknown) => (problem ??= describe(e));
    for (const target of [...this.undeleted]) await this.remove(target).catch(failed);

    let copied = 0;
    let failures = 0;
    const before = await this.inBucket();
    for await (const file of this.disk.list()) {
      if (await this.same(file, before.get(file.key))) continue;
      try {
        if (await this.copy(file.key)) copied++;
        failures = 0;
      } catch (e) {
        failed(e);
        if (++failures >= GIVE_UP) break;
      }
    }

    // Trust only what the bucket itself lists afterwards.
    await this.settled();
    const after = await this.inBucket();
    const report: MoveReport = { files: 0, bytes: 0, copied, missing: 0, undeleted: this.undeleted.size, extra: 0, problem };
    for await (const file of this.disk.list()) {
      report.files++;
      report.bytes += file.size;
      if (!(await this.same(file, after.get(file.key)))) report.missing++;
      after.delete(file.key);
    }
    report.extra = after.size;
    return report;
  }

  private async inBucket() {
    const files = new Map<string, StoredFile>();
    for await (const file of this.bucket.list()) files.set(file.key, file);
    return files;
  }

  /** Is the bucket's copy the same file, by its contents? (One deleted meanwhile needs no copy.) */
  private async same(file: StoredFile, copy: StoredFile | undefined): Promise<boolean> {
    if (copy?.md5 && copy.size === file.size) {
      const md5 = await this.disk.md5(file.key);
      return md5 === null || md5 === copy.md5;
    }
    return (await this.disk.md5(file.key)) === null;
  }
}

/**
 * After the switch to the bucket, while the disk is still attached: files left on the disk that
 * the bucket doesn't have, such as a photo uploaded in the old version's last seconds.
 */
export async function leftBehind(disk: StorageDriver, bucket: StorageDriver): Promise<{ files: number; missing: string[] }> {
  const left = new Set<string>();
  for await (const file of disk.list()) left.add(file.key);
  const files = left.size;
  if (files) for await (const file of bucket.list()) left.delete(file.key);
  return { files, missing: [...left] };
}

/** An S3 error in words that help whoever set the bucket up (never includes a key or secret). */
export function describe(e: unknown): string {
  const { name = "Error", message = "", code } = (e ?? {}) as { name?: string; message?: string; code?: string };
  const hint: Record<string, string> = {
    NoSuchBucket: "there is no bucket with that name (S3_BUCKET)",
    InvalidAccessKeyId: "the access key isn't known (S3_ACCESS_KEY_ID)",
    SignatureDoesNotMatch: "the secret doesn't match the access key (S3_SECRET_ACCESS_KEY)",
    Unauthorized: "the access key was refused (S3_ACCESS_KEY_ID)",
    AccessDenied: "the token isn't allowed to read and write this bucket",
    ENOTFOUND: "the address doesn't exist (S3_ENDPOINT)",
  };
  const id = code && hint[code] ? code : name;
  return hint[id] ? `${id}: ${hint[id]}` : `${id}: ${message.slice(0, 200)}`;
}
