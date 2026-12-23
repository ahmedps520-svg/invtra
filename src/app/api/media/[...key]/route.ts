import { NextResponse, type NextRequest } from "next/server";
import { contentTypeFor, signMedia, storage } from "@/server/storage";
import { isSafeKey, type ByteRange } from "@/server/storage/types";
import { safeEqual } from "@/server/security/tokens";

function parseRange(header: string | null): ByteRange | undefined {
  const m = header?.match(/^bytes=(\d*)-(\d*)$/);
  if (!m || (!m[1] && !m[2])) return undefined;
  if (!m[1]) return { suffix: Number(m[2]) };
  return { start: Number(m[1]), end: m[2] ? Number(m[2]) : undefined };
}

/** Without this, Next.js answers HEAD by running GET, and the opened file would never be read or closed. */
export async function HEAD(req: NextRequest, ctx: { params: Promise<{ key: string[] }> }) {
  const res = await GET(req, ctx);
  await res.body?.cancel();
  return new NextResponse(null, { status: res.status, headers: res.headers });
}

/** Serves stored files (photos, music, videos) from the disk or the bucket. Requires a valid, unexpired signature. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ key: string[] }> }) {
  const { key: parts } = await ctx.params;
  const key = parts.map(decodeURIComponent).join("/");
  const exp = Number(req.nextUrl.searchParams.get("exp"));
  const sig = req.nextUrl.searchParams.get("sig") ?? "";
  if (!Number.isFinite(exp) || exp * 1000 < Date.now() || !safeEqual(sig, signMedia(key, exp))) {
    return new NextResponse(null, { status: 403 });
  }
  if (!isSafeKey(key)) return new NextResponse(null, { status: 400 });

  // Byte ranges are required by Safari/iOS for <audio> and <video> playback.
  const range = parseRange(req.headers.get("range"));
  let file;
  try {
    file = await storage().open(key, range);
  } catch (e) {
    console.error(`[storage] reading a file failed: ${e instanceof Error ? e.name : "unknown error"}`);
    // Not kept by browsers: the next view tries again.
    return new NextResponse(null, { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } });
  }
  if (!file) return new NextResponse(null, { status: 404 });
  if (file === "range") return new NextResponse(null, { status: 416 });

  const maxAge = Math.max(0, Math.min(exp - Math.floor(Date.now() / 1000), 7 * 86400));
  return new NextResponse(file.body, {
    status: range ? 206 : 200,
    headers: {
      "Content-Type": contentTypeFor(key),
      "Cache-Control": `private, max-age=${maxAge}, immutable`,
      "X-Content-Type-Options": "nosniff",
      "Accept-Ranges": "bytes",
      "Content-Length": String(file.end - file.start + 1),
      ...(range ? { "Content-Range": `bytes ${file.start}-${file.end}/${file.size}` } : {}),
    },
  });
}
