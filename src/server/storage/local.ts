import { createHash } from "node:crypto";
import { createReadStream, promises as fs } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { assertSafeKey, isSafeKey, resolveRange, type ByteRange, type OpenFile, type StorageDriver, type StoredFile } from "./types";

const missing = (e: unknown) => ["ENOENT", "ENOTDIR", "EISDIR"].includes((e as NodeJS.ErrnoException).code ?? "");

/** Files in a folder: development, and the server's own disk. */
export class LocalStorageDriver implements StorageDriver {
  private root: string;
  constructor(dir: string) {
    this.root = path.resolve(process.cwd(), dir);
  }

  private file(key: string) {
    assertSafeKey(key);
    const full = path.resolve(this.root, key);
    if (!full.startsWith(this.root + path.sep)) throw new Error("Storage key escapes root");
    return full;
  }

  async put(key: string, data: Buffer) {
    const full = this.file(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, data);
  }

  async get(key: string) {
    try {
      return await fs.readFile(this.file(key));
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  }

  async open(key: string, range?: ByteRange): Promise<OpenFile | "range" | null> {
    const full = this.file(key);
    const stat = await fs.stat(full).catch((e) => {
      if (missing(e)) return null;
      throw e;
    });
    if (!stat?.isFile()) return null;
    if (!stat.size && !range) return { size: 0, start: 0, end: -1, body: null };
    const part = resolveRange(stat.size, range);
    if (!part) return "range";
    return { size: stat.size, ...part, body: Readable.toWeb(createReadStream(full, part)) as ReadableStream<Uint8Array> };
  }

  async delete(key: string) {
    await fs.rm(this.file(key), { force: true });
  }

  async deletePrefix(prefix: string) {
    const dir = this.file(prefix.replace(/\/$/, ""));
    await fs.rm(dir, { recursive: true, force: true });
  }

  /** MD5 of a file's contents, or null when it's gone. */
  async md5(key: string): Promise<string | null> {
    const hash = createHash("md5");
    try {
      for await (const chunk of createReadStream(this.file(key))) hash.update(chunk as Buffer);
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
    return hash.digest("hex");
  }

  async *list(): AsyncGenerator<StoredFile> {
    const folders = [this.root];
    for (let folder = folders.pop(); folder; folder = folders.pop()) {
      const entries = await fs.readdir(folder, { withFileTypes: true }).catch((e) => {
        if (missing(e)) return []; // removed while listing
        throw e;
      });
      for (const entry of entries) {
        const full = path.join(folder, entry.name);
        const key = path.relative(this.root, full).split(path.sep).join("/");
        // Not ours: names the app never makes (a disk's own "lost+found", for one).
        if (!isSafeKey(key)) continue;
        if (entry.isDirectory()) folders.push(full);
        else if (entry.isFile()) {
          const size = await fs.stat(full).then((s) => s.size, () => null);
          if (size !== null) yield { key, size };
        }
      }
    }
  }
}
