// Starts everything the click-through tests need, from nothing, each time:
// a production build of the website, and the real server with an empty database
// of made-up users. The database is in memory, and the server is given no
// Cloudflare account, so nothing here can reach the live one.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { API, API_PORT, SITE_PORT } from "./addresses.mjs";
import { SEASONS, USERS, userKey } from "./seed.mjs";

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const server = path.resolve(web, "../server");
const work = path.join(web, ".e2e"); // gitignored
const site = path.join(work, "site");
const bundle = path.join(work, "server");

let miniflare = null;
async function stop(code) {
  await miniflare?.dispose(); // its database processes outlive us otherwise
  process.exit(code);
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));

function run(cwd, command, args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(path.join(cwd, "node_modules/.bin", command), args, {
      cwd,
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (output += d));
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} stopped (${code}):\n${output}`))
    );
  });
}

async function buildSite() {
  await run(web, "vue-cli-service", ["build", "--dest", site], {
    VUE_APP_API_BASE_URL: API,
    // No Clerk. The site needs some token to count as signed in; the tests
    // swap it for the made-up user's own key (see fixtures.js).
    VUE_APP_CLERK_PUBLISHABLE_KEY: "",
    VUE_APP_DEV_AUTH_TOKEN: "replaced-by-the-tests",
  });
}

const quote = (v) => `'${String(v).replaceAll("'", "''")}'`;

/** Every migration, then the users, the season list and the Ranked flag. */
async function fillDatabase(d1) {
  const migrations = path.join(server, "migrations");
  for (const file of fs.readdirSync(migrations).sort()) {
    const statements = fs
      .readFileSync(path.join(migrations, file), "utf8")
      .replace(/--.*$/gm, "")
      .split(";")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    await d1.exec(statements.join("\n"));
  }

  const now = "datetime('now')";
  const users = Array.from({ length: USERS }, (_, n) => n);
  const hash = (key) => createHash("sha256").update(key).digest("hex");
  await d1.exec(
    [
      `INSERT INTO "User" ("id", "email", "clerkUserId", "updatedAt") VALUES ${users
        .map((n) => `('e2e-${n}', 'e2e-${n}@example.com', 'e2e-${n}', ${now})`)
        .join(", ")}`,
      `INSERT INTO "ApiKey" ("id", "name", "keyHash", "keyPrefix", "userId", "updatedAt") VALUES ${users
        .map((n) => `('e2e-${n}', 'e2e', '${hash(userKey(n))}', '${userKey(n)}', 'e2e-${n}', ${now})`)
        .join(", ")}`,
      // Otherwise the server would fetch the season list from the wiki.
      `INSERT INTO "ScrapeCache" ("key", "value") VALUES ('finals-seasons', ${quote(JSON.stringify(SEASONS))})`,
      `UPDATE "FeatureFlag" SET "enabledGlobally" = 1 WHERE "key" = 'ranked'`,
    ].join("\n")
  );
}

async function startServer() {
  // Only builds it: --dry-run uploads nothing and needs no account.
  await run(server, "wrangler", ["deploy", "--dry-run", "--outdir", bundle]);

  // Not `wrangler dev`: that reads the developer's private .dev.vars, and its
  // proxy now and then answers 503 when busy.
  const require = createRequire(path.join(server, "package.json"));
  const { Miniflare } = require("miniflare");
  const config = require("wrangler").unstable_readConfig({ config: path.join(server, "wrangler.jsonc") });
  const log = fs.createWriteStream(path.join(work, "server.log"));
  miniflare = new Miniflare({
    port: API_PORT,
    modules: true,
    modulesRoot: bundle,
    scriptPath: path.join(bundle, "index.js"),
    modulesRules: [{ type: "CompiledWasm", include: ["**/*.wasm"] }],
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: config.compatibility_flags,
    bindings: { ...config.vars, CLERK_SECRET_KEY: "only-signs-live-update-tokens" },
    d1Databases: { D1: "e2e" },
    durableObjects: { USER_STREAM: { className: "UserStream", useSQLite: true } },
    handleRuntimeStdio(stdout, stderr) {
      stdout.pipe(log);
      stderr.pipe(log);
    },
  });
  await fillDatabase(await miniflare.getD1Database("D1"));
}

const TYPES = {
  ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json",
  ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json",
};
let nextUser = 0;

function serveSite() {
  http
    .createServer((req, res) => {
      const { pathname } = new URL(req.url, "http://localhost");
      // Hands each test a user nobody else has.
      if (pathname === "/e2e-user") return res.end(String(nextUser++));
      let file = path.join(site, path.normalize(decodeURIComponent(pathname)));
      // Anything that isn't a file is a page of the app, as on the live site.
      if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(site, "index.html");
      res.setHeader("content-type", TYPES[path.extname(file)] || "application/octet-stream");
      fs.createReadStream(file).pipe(res);
    })
    .listen(SITE_PORT, "localhost");
}

try {
  fs.rmSync(work, { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  await Promise.all([buildSite(), startServer()]);
  serveSite(); // last: Playwright starts testing once this answers
} catch (e) {
  console.error(e.message);
  await stop(1);
}
