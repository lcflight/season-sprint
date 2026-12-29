import fs from "fs";
import path from "path";
import { Miniflare } from "miniflare";
import { afterEach } from "vitest";

// Miniflare waits here for each answer from its helper thread, which first sets a
// flag and then sends a wake-up. On a busy computer the wake-up for one answer can
// arrive during the wait for the next, which then fails for want of an answer
// ("AssertionError: false == true"). So keep waiting until the flag is set.
const wait = Atomics.wait.bind(Atomics) as (...args: unknown[]) => "ok" | "not-equal" | "timed-out";
Atomics.wait = ((flags: Int32Array, index: number, value: number, timeout?: number) => {
  let result = wait(flags, index, value, timeout);
  while (timeout === undefined && result === "ok" && Atomics.load(flags, index) === value) {
    result = wait(flags, index, value);
  }
  return result;
}) as typeof Atomics.wait;

const running: Miniflare[] = [];

// Miniflare starts database processes that outlive the tests, for good, unless
// they are stopped: 56 of them, about 1 GB, every time the tests ran.
afterEach(async () => {
  await Promise.all(running.splice(0).map((mf) => mf.dispose()));
});

const MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

/** Migration file names, oldest first. */
export const migrationFiles = () => fs.readdirSync(MIGRATIONS_DIR).sort();

export async function applyMigration(d1: D1Database, file: string) {
  await applySql(d1, fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
}

export async function applySql(d1: D1Database, sql: string) {
  const statements = sql
    .replace(/--.*$/gm, "")
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter((s) => s.length > 0);
  if (statements.length) await d1.exec(statements.join("\n"));
}

/** A database without any tables, closed after the test. */
export async function createEmptyD1(): Promise<D1Database> {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: "test",
          compatibilityDate: "2025-09-11", // as in wrangler.jsonc
          manifest: {
            mainModule: "index.mjs",
            modulesRoot: "/",
            modules: { "index.mjs": { type: "esm", contents: "export default { fetch: () => new Response('ok') }" } },
          },
          env: { DB: { type: "d1", id: "test-db" } },
        },
      },
    ],
  });
  running.push(mf);
  return await mf.getD1Database("DB");
}

/** An empty database with every migration applied, closed after the test. */
export async function createTestD1(): Promise<D1Database> {
  const d1 = await createEmptyD1();
  for (const file of migrationFiles()) await applyMigration(d1, file);
  return d1;
}
