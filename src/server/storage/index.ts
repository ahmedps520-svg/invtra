import { env, type Env } from "@/server/env";
import { logError } from "@/server/log";
import { hmac } from "@/server/security/tokens";
import { LocalStorageDriver } from "./local";
import { describe, leftBehind, MovingStorageDriver } from "./moving";
import { S3StorageDriver, type S3Options } from "./s3";
import { assertSafeKey, type StorageDriver } from "./types";

export type { StorageDriver } from "./types";
export { contentTypeFor } from "./content-type";

/** The bucket described by the S3_* settings, or null while any of them is missing. */
export function bucketSettings(e: Env): S3Options | null {
  if (!e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY) return null;
  let endpoint: string | undefined;
  if (e.S3_ENDPOINT) {
    // Cloudflare shows the address with the bucket's name behind it: only the host counts.
    const url = URL.parse(e.S3_ENDPOINT.includes("://") ? e.S3_ENDPOINT : `https://${e.S3_ENDPOINT}`);
    if (!url) return null;
    endpoint = url.origin;
  }
  return {
    bucket: e.S3_BUCKET,
    region: e.S3_REGION,
    endpoint,
    accessKeyId: e.S3_ACCESS_KEY_ID,
    secretAccessKey: e.S3_SECRET_ACCESS_KEY,
    // R2 answers on <account>.r2.cloudflarestorage.com/<bucket> in every jurisdiction.
    forcePathStyle: e.S3_FORCE_PATH_STYLE || Boolean(endpoint?.endsWith(".r2.cloudflarestorage.com")),
  };
}

function createDriver(): StorageDriver {
  const e = env();
  const bucket = bucketSettings(e);
  if (e.STORAGE_DRIVER === "s3") {
    if (!bucket) throw new Error("STORAGE_DRIVER=s3 needs S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and a valid S3_ENDPOINT.");
    return new S3StorageDriver(bucket);
  }
  const disk = new LocalStorageDriver(e.LOCAL_STORAGE_DIR);
  if (!bucket) return disk;
  return new MovingStorageDriver(disk, new S3StorageDriver(bucket), (what, error) => console.warn(`[storage] ${what} in the bucket failed: ${describe(error)}`));
}

// Shared by the whole process: Next.js loads this module more than once, and files on their way
// to the bucket must wait in one queue.
const g = globalThis as unknown as { __invtraStorage?: StorageDriver; __invtraStorageMove?: boolean };

/**
 * Where files are kept: a folder (STORAGE_DRIVER=local), a bucket (s3), or — local with the S3_*
 * settings filled in — the folder with a bucket being filled behind it (see ./moving.ts).
 */
export function storage(): StorageDriver {
  return (g.__invtraStorage ??= createDriver());
}

const MINUTE = 60_000;

/** On server start: when files are moving to a bucket, copy them and say how it's going in the log. */
export function startStorageMove() {
  // `next build` runs without the server's settings.
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  const e = env();
  if (e.STORAGE_DRIVER === "local" && (e.S3_ENDPOINT || e.S3_ACCESS_KEY_ID || e.S3_SECRET_ACCESS_KEY) && !bucketSettings(e)) {
    const unset = (["S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"] as const).filter((k) => !e[k]);
    console.warn(`[storage] Files stay on the disk: ${unset.length ? `${unset.join(", ")} not set` : "S3_ENDPOINT isn't an address"}.`);
  }
  const driver = storage();
  if (g.__invtraStorageMove) return;
  g.__invtraStorageMove = true;
  if (driver instanceof S3StorageDriver) {
    leftBehind(new LocalStorageDriver(e.LOCAL_STORAGE_DIR), driver)
      .then(({ files, missing }) => {
        if (files) console.log(`[storage] Files are in the bucket. The old disk still has ${files}; ${missing.length} of them aren't in the bucket${missing.length ? `: ${missing.slice(0, 20).join(", ")}` : ""}.`);
      })
      .catch((error) => console.warn(`[storage] The bucket can't be read: ${describe(error)}`));
    return;
  }
  if (!(driver instanceof MovingStorageDriver)) return;
  let reported: string | null = null;
  const pass = async () => {
    let wait = 360 * MINUTE;
    try {
      const r = await driver.sync();
      const mb = (r.bytes / 1e6).toFixed(1);
      if (r.missing || r.undeleted || r.problem) throw new Error(`${r.missing} of ${r.files} files (${mb} MB in all) aren't in the bucket yet, ${r.undeleted} deletions are waiting. ${r.problem ?? ""}`.trim());
      console.log(`[storage] Copy complete: all ${r.files} files on the disk (${mb} MB) are in the bucket; ${r.copied} copied just now, ${r.extra} others in the bucket.`);
      reported = null;
    } catch (e) {
      wait = 10 * MINUTE;
      const message = e instanceof Error && e.name === "Error" ? e.message : describe(e);
      console.warn(`[storage] Copy not complete: ${message}`);
      // Admin → System errors: once per problem, not every ten minutes.
      if (message !== reported) await logError("storage:move", new Error(message), undefined, "warn");
      reported = message;
    }
    setTimeout(pass, wait).unref();
  };
  // Let the server settle first: it shares a small machine with the copying.
  setTimeout(pass, 20_000).unref();
}

/** Signature of a file's address (see src/app/api/media). */
export function signMedia(key: string, exp: number) {
  return hmac(`media:${key}:${exp}`);
}

/**
 * Signed, expiring address of a stored file, wherever it's kept: files are always served from
 * INVTRA's own address. Expiry is rounded to a day boundary so the same file keeps the same
 * address for a while and browsers can reuse their copy.
 */
export async function mediaUrl(key: string | null | undefined, days = 7): Promise<string | null> {
  if (!key) return null;
  assertSafeKey(key);
  const dayMs = 86_400_000;
  const exp = Math.floor((Math.ceil(Date.now() / dayMs) * dayMs + days * dayMs) / 1000);
  return `/api/media/${key}?exp=${exp}&sig=${signMedia(key, exp)}`;
}
