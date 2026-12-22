/**
 * Production start: apply migrations, seed reference data, then serve.
 *
 * When the database can't be reached (its host restarting or under maintenance) the web server
 * starts anyway and the migrations and seed are retried until the database is back. Pages that
 * don't need the database keep working, and the host doesn't see a crash loop. A migration that
 * really fails still stops the start, as it should.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (p) => path.join(root, "node_modules", p);

/** Prisma and Postgres errors that mean "not reachable right now" rather than "broken". */
const UNREACHABLE =
  /P1001|P1002|P1008|P1017|57P0[1-3]|Can't reach database server|database system is (starting up|shutting down|in recovery)|terminating connection|ECONNREFUSED|ECONNRESET|ETIMEDOUT/i;

const log = (message) => console.log(`[invtra] ${message}`);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Run a Node script to the end, passing its output through. */
function run(args) {
  return new Promise((resolve) => {
    let output = "";
    const child = spawn(process.execPath, args, { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    const keep = (stream) => (chunk) => {
      stream.write(chunk);
      output = (output + chunk).slice(-20_000);
    };
    child.stdout.on("data", keep(process.stdout));
    child.stderr.on("data", keep(process.stderr));
    child.on("error", (e) => resolve({ ok: false, output: String(e) }));
    child.on("close", (code) => resolve({ ok: code === 0, output }));
  });
}

/** Migrations and reference data (both safe to repeat): "ready", "unreachable" or "failed". */
async function prepareDatabase() {
  for (const args of [
    [bin("prisma/build/index.js"), "migrate", "deploy"],
    [bin("tsx/dist/cli.mjs"), "prisma/seed.ts"],
  ]) {
    const r = await run(args);
    if (!r.ok) return UNREACHABLE.test(r.output) ? "unreachable" : "failed";
  }
  return "ready";
}

let stopping = false;
let server = null;
let exitCode = null;

function serve() {
  server = spawn(process.execPath, [bin("next/dist/bin/next"), "start", ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
  server.on("error", (e) => {
    console.error("[invtra] The web server could not start:", e);
    process.exit(1);
  });
  server.on("exit", (code, signal) => process.exit(exitCode ?? code ?? (signal === "SIGTERM" || signal === "SIGINT" ? 0 : 1)));
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => {
    stopping = true;
    if (server) server.kill(signal);
    else process.exit(0);
  });
}

let state = await prepareDatabase();
if (state === "failed") process.exit(1);
if (state === "unreachable") log("The database can't be reached yet: starting the website, and trying again in the background.");
serve();

for (let wait = 3000; state === "unreachable" && !stopping; wait = Math.min(30_000, wait * 1.5)) {
  await sleep(wait);
  if (stopping) break;
  state = await prepareDatabase();
  if (state === "ready") log("The database is back: migrations and reference data are up to date.");
}
if (state === "failed" && !stopping) {
  console.error("[invtra] The database update failed: stopping.");
  exitCode = 1;
  server.kill("SIGTERM");
}
