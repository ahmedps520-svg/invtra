/**
 * Runs once when the Next.js server starts. With INLINE_WORKER=true the queue worker
 * runs inside the web process (ideal for development and single-instance hosting).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Image work (sharp/libvips) on a small server: a small decoded-image cache and one thread
  // per image, so memory stays well inside the instance's 512 MB.
  const sharp = (await import("sharp")).default;
  sharp.cache({ memory: 16, files: 0, items: 50 });
  sharp.concurrency(1);
  const { startStorageMove } = await import("@/server/storage");
  startStorageMove();
  if (process.env.INLINE_WORKER !== "true") return;
  const { startWorker } = await import("@/server/queue/worker");
  startWorker({ concurrency: Number(process.env.WORKER_CONCURRENCY ?? 4), label: "inline" });
}
