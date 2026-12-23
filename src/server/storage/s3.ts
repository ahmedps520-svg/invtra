import { createHash } from "node:crypto";
import { DeleteObjectCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { assertSafeKey, resolveRange, type ByteRange, type OpenFile, type StorageDriver, type StoredFile } from "./types";

export interface S3Options {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

/** Deletions sent at a time when a whole folder goes. */
const DELETE_BATCH = 10;

const status = (e: unknown) => (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
/** The file isn't there (a missing bucket is a set-up mistake, and stays an error). */
const missing = (e: unknown) => (e as { name?: string }).name === "NoSuchKey";

/** S3-compatible storage (Cloudflare R2, AWS S3, MinIO…). The bucket stays private: files are served by /api/media. */
export class S3StorageDriver implements StorageDriver {
  private client: S3Client;
  readonly bucket: string;

  constructor(opts: S3Options) {
    this.bucket = opts.bucket;
    this.client = new S3Client({
      region: opts.region,
      endpoint: opts.endpoint,
      forcePathStyle: opts.forcePathStyle,
      credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
      maxAttempts: 3,
      requestHandler: { connectionTimeout: 3_000, socketTimeout: 10_000 },
      // The SDK's default CRC checksums aren't documented by every S3-compatible store;
      // uploads carry Content-MD5 instead, so a damaged upload is refused.
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
    });
  }

  async put(key: string, data: Buffer, contentType: string) {
    assertSafeKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentLength: data.length,
        ContentMD5: createHash("md5").update(data).digest("base64"),
        ContentType: contentType,
      }),
    );
  }

  async get(key: string) {
    assertSafeKey(key);
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      return Buffer.from((await res.Body?.transformToByteArray()) ?? []);
    } catch (e) {
      if (missing(e)) return null;
      throw e;
    }
  }

  async open(key: string, range?: ByteRange): Promise<OpenFile | "range" | null> {
    assertSafeKey(key);
    const Range = !range ? undefined : "suffix" in range ? `bytes=-${range.suffix}` : `bytes=${range.start}-${range.end ?? ""}`;
    try {
      const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key, Range }));
      const body = (res.Body?.transformToWebStream() as ReadableStream<Uint8Array> | undefined) ?? null;
      const m = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(res.ContentRange ?? "");
      if (m) return { start: Number(m[1]), end: Number(m[2]), size: Number(m[3]), body };
      const size = res.ContentLength ?? 0;
      return { size, ...resolveRange(size)!, body };
    } catch (e) {
      if (missing(e)) return null;
      if (status(e) === 416) return "range";
      throw e;
    }
  }

  async delete(key: string) {
    assertSafeKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deletePrefix(prefix: string) {
    // Always a whole folder: "u/ab" must not take "u/abc" with it.
    const folder = `${prefix.replace(/\/$/, "")}/`;
    assertSafeKey(folder.slice(0, -1));
    const keys: string[] = [];
    for await (const file of this.list(folder)) keys.push(file.key);
    for (let i = 0; i < keys.length; i += DELETE_BATCH) await Promise.all(keys.slice(i, i + DELETE_BATCH).map((k) => this.delete(k)));
  }

  async *list(prefix?: string): AsyncGenerator<StoredFile> {
    let token: string | undefined;
    do {
      const page = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of page.Contents ?? []) {
        // The ETag of a file uploaded in one go (as put does) is its MD5.
        if (o.Key) yield { key: o.Key, size: o.Size ?? 0, md5: /^"?([0-9a-f]{32})"?$/.exec(o.ETag ?? "")?.[1] };
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }
}
