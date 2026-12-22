import { NextResponse } from "next/server";
import { db } from "@/server/db";

/** How long a slow database may hold up the answer (the host gives up after 5 seconds). */
const DATABASE_WAIT_MS = 2000;

/** One check at a time, however often the host asks while the database isn't answering. */
let checking: Promise<boolean> | null = null;

async function databaseUp(): Promise<boolean> {
  checking ??= db.$queryRaw`SELECT 1`
    .then(
      () => true,
      () => false,
    )
    .finally(() => {
      checking = null;
    });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), DATABASE_WAIT_MS);
  });
  try {
    return await Promise.race([checking, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Liveness check for the host: 200 while the web server is running. Trouble with the database is
 * reported (`database: false`) but doesn't fail the check — restarting the web server wouldn't
 * bring the database back, it would only take the rest of the site down with it.
 */
export async function GET() {
  return NextResponse.json({ ok: true, database: await databaseUp() }, { headers: { "Cache-Control": "no-store" } });
}
