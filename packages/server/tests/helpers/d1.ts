import fs from "fs";
import path from "path";
import { Miniflare } from "miniflare";
import { afterEach } from "vitest";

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
  // exec() rather than a batch of prepare()s: on a busy computer prepare()
  // now and then fails inside Miniflare ("AssertionError: false == true"),
  // and this was nearly every such call. The tests' own can still hit it.
  if (statements.length) await d1.exec(statements.join("\n"));
}

/** A database without any tables, closed after the test. */
export async function createEmptyD1(): Promise<D1Database> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: { DB: "test-db" },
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
