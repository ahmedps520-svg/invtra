import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server";
import { parseEnv } from "@/server/env";
import { bucketSettings, mediaUrl } from "@/server/storage";
import { LocalStorageDriver } from "@/server/storage/local";
import { describe as explain, leftBehind, MovingStorageDriver } from "@/server/storage/moving";
import { S3StorageDriver } from "@/server/storage/s3";
import type { OpenFile, StorageDriver } from "@/server/storage/types";

/** A tiny S3: one bucket, "photos", in memory (path-style addresses, two files per list page). */
const files = new Map<string, Buffer>();
let refuse: ((method: string, key: string) => [number, string] | null) | null = null;
let server: Server;
let endpoint = "";
const requests: string[] = [];

beforeAll(async () => {
  server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://s3");
    const [, bucket, ...rest] = url.pathname.split("/");
    const key = decodeURIComponent(rest.join("/"));
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = Buffer.concat(chunks);
    requests.push(`${req.method} ${key}`);
    const error = (status: number, code: string) => res.writeHead(status, { "Content-Type": "application/xml" }).end(`<Error><Code>${code}</Code><Message>${code}</Message></Error>`);
    const refused = refuse?.(req.method!, key);
    if (refused) return error(...refused);
    if (bucket !== "photos") return error(404, "NoSuchBucket");
    if (!req.headers.authorization?.includes("Credential=key/")) return error(403, "InvalidAccessKeyId");
    const md5 = (b: Buffer, as: "hex" | "base64") => createHash("md5").update(b).digest(as);
    if (req.method === "PUT") {
      if (req.headers["content-md5"] !== md5(body, "base64")) return error(400, "BadDigest");
      files.set(key, body);
      return res.writeHead(200, { ETag: `"${md5(body, "hex")}"` }).end();
    }
    if (req.method === "DELETE") return files.delete(key), res.writeHead(204).end();
    if (!key) {
      const prefix = url.searchParams.get("prefix") ?? "";
      const all = [...files.keys()].filter((k) => k.startsWith(prefix)).sort();
      const from = Number(url.searchParams.get("continuation-token") ?? 0);
      const page = all.slice(from, from + 2).map((k) => `<Contents><Key>${k}</Key><Size>${files.get(k)!.length}</Size><ETag>&quot;${md5(files.get(k)!, "hex")}&quot;</ETag></Contents>`);
      const more = from + 2 < all.length;
      return res.writeHead(200, { "Content-Type": "application/xml" }).end(`<ListBucketResult><IsTruncated>${more}</IsTruncated>${more ? `<NextContinuationToken>${from + 2}</NextContinuationToken>` : ""}${page.join("")}</ListBucketResult>`);
    }
    const data = files.get(key);
    if (!data) return error(404, "NoSuchKey");
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
    if (!m) return res.writeHead(200, { "Content-Length": data.length }).end(data);
    const start = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
    if (start > end) return error(416, "InvalidRange");
    res.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${data.length}`, "Content-Length": end - start + 1 }).end(data.subarray(start, end + 1));
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

const folders: string[] = [];
afterAll(async () => {
  server.close();
  for (const f of folders) await rm(f, { recursive: true, force: true });
});
beforeEach(() => {
  files.clear();
  requests.length = 0;
  refuse = null;
});

const newFolder = async () => {
  const f = await mkdtemp(path.join(tmpdir(), "invtra-storage-"));
  folders.push(f);
  return f;
};
const bucket = (over: Partial<ConstructorParameters<typeof S3StorageDriver>[0]> = {}) =>
  new S3StorageDriver({ bucket: "photos", region: "auto", endpoint, accessKeyId: "key", secretAccessKey: "secret", forcePathStyle: true, ...over });
const text = async (f: OpenFile | "range" | null) => (f && f !== "range" ? await new Response(f.body).text() : f);
const keys = async (d: StorageDriver) => {
  const out: string[] = [];
  for await (const f of d.list()) out.push(`${f.key}:${f.size}`);
  return out.sort();
};

describe.each([
  ["the disk", async () => new LocalStorageDriver(await newFolder())],
  ["a bucket", async () => bucket()],
] as [string, () => Promise<StorageDriver>][])("files in %s", (_name, make) => {
  it("are written, read whole or in part, listed and deleted", async () => {
    const d = await make();
    for (const k of ["u/a/1.jpg", "u/a/deep/2.jpg", "u/ab/3.jpg", "renders/e/4.png"]) await d.put(k, Buffer.from(`file ${k}`), "image/jpeg");
    expect((await d.get("u/a/1.jpg"))?.toString()).toBe("file u/a/1.jpg");
    expect(await d.get("u/none.jpg")).toBeNull();
    expect(await d.open("u/none.jpg")).toBeNull();
    expect(await keys(d)).toEqual(["renders/e/4.png:20", "u/a/1.jpg:14", "u/a/deep/2.jpg:19", "u/ab/3.jpg:15"]);

    expect(await d.open("u/a/1.jpg")).toMatchObject({ size: 14, start: 0, end: 13 });
    expect(await text(await d.open("u/a/1.jpg"))).toBe("file u/a/1.jpg");
    const part = await d.open("u/a/1.jpg", { start: 5, end: 7 });
    expect(part).toMatchObject({ size: 14, start: 5, end: 7 });
    expect(await text(part)).toBe("u/a");
    expect(await text(await d.open("u/a/1.jpg", { start: 9 }))).toBe("1.jpg");
    expect(await text(await d.open("u/a/1.jpg", { start: 9, end: 999 }))).toBe("1.jpg");
    expect(await text(await d.open("u/a/1.jpg", { suffix: 4 }))).toBe(".jpg");
    expect(await d.open("u/a/1.jpg", { start: 14 })).toBe("range");

    await d.deletePrefix("u/a"); // the folder only, not "u/ab"
    expect(await keys(d)).toEqual(["renders/e/4.png:20", "u/ab/3.jpg:15"]);
    await d.delete("u/ab/3.jpg");
    await d.delete("u/ab/3.jpg"); // already gone
    expect(await keys(d)).toEqual(["renders/e/4.png:20"]);
    await expect(d.get("../secret")).rejects.toThrow("Unsafe");
  });
});

describe("moving files from the disk to a bucket", () => {
  const setUp = async (over = {}) => {
    const disk = new LocalStorageDriver(await newFolder());
    const problems: string[] = [];
    return { disk, problems, moving: new MovingStorageDriver(disk, bucket(over), (what, e) => problems.push(`${what} ${explain(e)}`)) };
  };

  it("copies what's there, then keeps the bucket the same as the disk", async () => {
    const { disk, moving, problems } = await setUp();
    for (const k of ["a/1.jpg", "a/2.jpg", "b/3.jpg"]) await disk.put(k, Buffer.from(k));
    expect(await moving.sync()).toEqual({ files: 3, bytes: 21, copied: 3, missing: 0, undeleted: 0, extra: 0, problem: null });
    requests.length = 0;
    expect(await moving.sync()).toMatchObject({ files: 3, copied: 0, missing: 0 });
    expect(requests.some((r) => r.startsWith("PUT"))).toBe(false);

    await moving.put("c/4.jpg", Buffer.from("new"));
    await moving.delete("a/1.jpg");
    await moving.deletePrefix("b/");
    await moving.settled();
    expect([...files.keys()].sort()).toEqual(["a/2.jpg", "c/4.jpg"]);
    expect(problems).toEqual([]);
  });

  it("notices a copy that differs, even at the same size", async () => {
    const { disk, moving } = await setUp();
    await disk.put("a.jpg", Buffer.from("right"));
    files.set("a.jpg", Buffer.from("wrong"));
    expect(await moving.sync()).toMatchObject({ copied: 1, missing: 0 });
    expect(files.get("a.jpg")!.toString()).toBe("right");
  });

  it("never brings a deleted file back", async () => {
    const { moving } = await setUp();
    await moving.put("a.jpg", Buffer.from("photo"));
    await moving.delete("a.jpg"); // before its copy may have left
    await moving.settled();
    expect(files.size).toBe(0);
  });

  it("customers don't notice a bucket that's down; it catches up afterwards", async () => {
    const { moving, problems } = await setUp();
    await moving.put("old.jpg", Buffer.from("old"));
    await moving.settled();
    refuse = () => [403, "AccessDenied"];
    await moving.put("new.jpg", Buffer.from("new"));
    await moving.delete("old.jpg");
    expect((await moving.get("new.jpg"))!.toString()).toBe("new");
    requests.length = 0;
    expect(await moving.get("old.jpg")).toBeNull();
    expect(requests.some((r) => r.startsWith("GET"))).toBe(false); // nobody waits for the bucket
    await moving.settled();
    expect(problems.length).toBeGreaterThanOrEqual(2);
    await expect(moving.sync()).rejects.toThrow();

    refuse = null;
    expect(await moving.sync()).toEqual({ files: 1, bytes: 3, copied: 1, missing: 0, undeleted: 0, extra: 0, problem: null });
    expect([...files.keys()]).toEqual(["new.jpg"]);
  });

  it("reports what isn't copied, and stops asking a bucket that keeps refusing", async () => {
    const { disk, moving } = await setUp();
    for (let i = 0; i < 12; i++) await disk.put(`f/${i}.jpg`, Buffer.from(`${i}`));
    refuse = (method) => (method === "PUT" ? [403, "AccessDenied"] : null);
    const r = await moving.sync();
    expect(r).toMatchObject({ files: 12, copied: 0, missing: 12 });
    expect(r.problem).toContain("isn't allowed to read and write");
    expect(requests.filter((x) => x.startsWith("PUT")).length).toBe(5);
  });

  it("an empty disk never empties the bucket", async () => {
    const { moving } = await setUp();
    files.set("a.jpg", Buffer.from("photo"));
    expect(await moving.sync()).toMatchObject({ files: 0, missing: 0, extra: 1 });
    expect(files.size).toBe(1);
  });

  it("after the switch, finds files only the old disk has", async () => {
    const { disk, moving } = await setUp();
    await disk.put("a/1.jpg", Buffer.from("1"));
    await moving.sync();
    expect(await leftBehind(disk, bucket())).toEqual({ files: 1, missing: [] });
    await disk.put("a/late.jpg", Buffer.from("2"));
    expect(await leftBehind(disk, bucket())).toEqual({ files: 2, missing: ["a/late.jpg"] });
    expect(await leftBehind(new LocalStorageDriver("/nowhere/at/all"), bucket())).toEqual({ files: 0, missing: [] }); // the disk is gone
  });

  it("explains set-up mistakes without repeating a key", async () => {
    for (const [over, words] of [
      [{ bucket: "typo" }, "no bucket with that name"],
      [{ accessKeyId: "wrong-key-123" }, "access key isn't known"],
    ] as const) {
      const { moving } = await setUp(over);
      const e = await moving.sync().catch((x: unknown) => x);
      expect(explain(e)).toContain(words);
      expect(explain(e)).not.toContain("wrong-key-123");
    }
  });
});

describe("storage settings", () => {
  const base = { DATABASE_URL: "postgresql://x", APP_URL: "https://invtra.store", APP_SECRET: "x".repeat(40), S3_BUCKET: "invtra", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" };
  const read = (over: Record<string, string>) => bucketSettings(parseEnv({ ...base, ...over } as unknown as NodeJS.ProcessEnv));

  it("accept values the way Cloudflare shows them", () => {
    const host = "https://abc.r2.cloudflarestorage.com";
    for (const S3_ENDPOINT of [host, `${host}/`, `${host}/invtra`, ` ${host}/invtra \n`, "abc.r2.cloudflarestorage.com"])
      expect(read({ S3_ENDPOINT, S3_SECRET_ACCESS_KEY: " secret\n" })).toMatchObject({ endpoint: host, bucket: "invtra", secretAccessKey: "secret", forcePathStyle: true });
    expect(read({ S3_ENDPOINT: "https://abc.eu.r2.cloudflarestorage.com" })).toMatchObject({ forcePathStyle: true });
    expect(read({})).toMatchObject({ endpoint: undefined, forcePathStyle: false });
  });

  it("stay off until they're complete", () => {
    expect(read({ S3_BUCKET: "" })).toBeNull();
    expect(read({ S3_SECRET_ACCESS_KEY: "  " })).toBeNull();
    expect(read({ S3_ENDPOINT: "https://" })).toBeNull();
  });
});

describe("addresses of stored files", () => {
  const g = globalThis as unknown as { __invtraStorage?: StorageDriver };
  const before = g.__invtraStorage;
  afterAll(() => {
    g.__invtraStorage = before;
  });
  const fetchFile = async (url: string, method: "GET" | "HEAD" = "GET", range?: string) => {
    const route = await import("@/app/api/media/[...key]/route");
    const req = new NextRequest(new URL(url, "https://invtra.store"), { method, headers: range ? { range } : {} });
    return route[method](req, { params: Promise.resolve({ key: new URL(url, "https://x").pathname.replace("/api/media/", "").split("/") }) });
  };

  it.each([
    ["the disk", async () => new LocalStorageDriver(await newFolder())],
    ["a bucket", async () => bucket()],
    ["both, while moving", async () => new MovingStorageDriver(new LocalStorageDriver(await newFolder()), bucket())],
  ] as [string, () => Promise<StorageDriver>][])("are the same, and serve the same, from %s", async (_name, make) => {
    vi.useFakeTimers({ now: new Date("2027-01-05T10:00:00Z"), toFake: ["Date"] });
    try {
      g.__invtraStorage = await make();
      await g.__invtraStorage.put("u/x/song.mp3", Buffer.from("0123456789"), "audio/mpeg");
      const url = (await mediaUrl("u/x/song.mp3"))!;
      // The end of the day, and a week.
      expect(url).toMatch(new RegExp(`^/api/media/u/x/song\\.mp3\\?exp=${Date.UTC(2027, 0, 13) / 1000}&sig=`));
      vi.setSystemTime(new Date("2027-01-05T18:00:00Z"));
      expect(await mediaUrl("u/x/song.mp3")).toBe(url); // so browsers reuse their copy all day

      const whole = await fetchFile(url);
      expect([whole.status, whole.headers.get("content-type"), whole.headers.get("content-length"), whole.headers.get("cache-control")]).toEqual([200, "audio/mpeg", "10", "private, max-age=604800, immutable"]);
      expect(await whole.text()).toBe("0123456789");
      const part = await fetchFile(url, "GET", "bytes=2-4");
      expect([part.status, part.headers.get("content-range"), await part.text()]).toEqual([206, "bytes 2-4/10", "234"]);
      expect((await fetchFile(url, "GET", "bytes=50-")).status).toBe(416);
      const head = await fetchFile(url, "HEAD");
      expect([head.status, head.headers.get("content-length"), head.body]).toEqual([200, "10", null]);

      expect((await fetchFile(url.replace("song", "other"))).status).toBe(403);
      expect((await fetchFile((await mediaUrl("u/x/none.mp3"))!)).status).toBe(404);
      vi.setSystemTime(new Date("2027-01-20T00:00:00Z"));
      expect((await fetchFile(url)).status).toBe(403);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a bucket in trouble gives a passing error, not a missing photo", async () => {
    g.__invtraStorage = bucket();
    refuse = () => [403, "AccessDenied"];
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fetchFile((await mediaUrl("u/x/photo.jpg"))!);
    quiet.mockRestore();
    expect([res.status, res.headers.get("cache-control")]).toEqual([503, "no-store"]);
  });
});
