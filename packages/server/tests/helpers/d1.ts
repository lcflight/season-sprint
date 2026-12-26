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

/** An empty database with every migration applied, closed after the test. */
export async function createTestD1(): Promise<D1Database> {
  const mf = new Miniflare({
    modules: true,
    script: "export default { fetch() { return new Response('ok'); } }",
    d1Databases: { DB: "test-db" },
  });
  running.push(mf);
  const d1 = await mf.getD1Database("DB");

  const migrationsDir = path.resolve(__dirname, "../../migrations");
  for (const file of fs.readdirSync(migrationsDir).sort()) {
    const statements = fs
      .readFileSync(path.join(migrationsDir, file), "utf8")
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter((s) => s.length > 0);
    // exec() rather than a batch of prepare()s: on a busy computer prepare()
    // now and then fails inside Miniflare ("AssertionError: false == true"),
    // and this was nearly every such call. The tests' own can still hit it.
    await d1.exec(statements.join("\n"));
  }

  return d1;
}
