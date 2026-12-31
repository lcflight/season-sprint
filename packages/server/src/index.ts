import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { CreateDeletionRequestInputSchema } from "@season-sprint/shared";
import type {
  CreateDeletionRequestAnswer,
  SeasonsAnswer,
  StreamTokenAnswer,
} from "@season-sprint/shared";
import type { Answer } from "./utils/answer";
import { DbService } from "./services/db";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { secureHeaders } from "hono/secure-headers";
import { getCachedSeasons, scrapeAndStore } from "./services/seasonScraper";
import { clerkOrDevToken, refuseApiKeys, resolveAuth } from "./middleware/auth";
import { getCurrentEmail } from "./getEmail";
import { deleteDueAccounts } from "./utils/removeAccount";
import { deleteGoneAccounts } from "./utils/goneAccounts";
import { checkIn } from "./utils/healthchecks";
import records from "./routes/records";
import apiKeys from "./routes/apiKeys";
import stream from "./routes/stream";
import flags from "./routes/flags";
import admin from "./routes/admin";
import usage from "./routes/usage";
import goals from "./routes/goals";
import accountDeletion from "./routes/accountDeletion";
import badgeSamples from "./routes/badgeSamples";

interface Bindings {
  D1: D1Database;
  USER_STREAM: DurableObjectNamespace;
  // "production" in deployed config; "development" only in local .dev.vars.
  // Closed set + required so a missing/typoed value can't silently enable the
  // dev-token bypass (the gate checks ENVIRONMENT === "development").
  ENVIRONMENT: "production" | "development";
  // Dev-only Clerk bypass. Set only in gitignored .dev.vars, so undefined in prod.
  DEV_AUTH_TOKEN?: string;
  DEV_USER_ID?: string;
  CLERK_PUBLISHABLE_KEY: string;
  CLERK_SECRET_KEY: string;
  // Sends emails (utils/email.ts). A secret, set only on the live server; none are
  // sent without it.
  RESEND_API_KEY?: string;
  // Tells Healthchecks.io that the scheduled job works (utils/healthchecks.ts). A secret,
  // set only on the live server; it isn't told without it.
  HEALTHCHECKS_PING_KEY?: string;
  // Comma-separated Clerk user IDs that are always admins. Bootstraps the admin
  // panel so the owner is never locked out regardless of the DB isAdmin flag.
  ADMIN_CLERK_USER_IDS?: string;
}

export interface Variables {
  db: DbService;
  auth: {
    userId: string;
    email?: string;
    // Signed in with a personal API key instead of a session. See refuseApiKeys.
    viaApiKey?: boolean;
  };
}

export interface Env {
  Bindings: Bindings;
  Variables: Variables;
}

const app = new Hono<Env>();

app.use("*", cors());

// The largest real request, 5,000 imported scores, is about 250 KB. Validation
// reads the whole body first, so refuse a huge one before that.
app.use("*", bodyLimit({ maxSize: 1024 * 1024 }));

// Baseline response-hardening headers. This is a JSON API consumed cross-origin
// by the browser SPA via `fetch` (CORS mode), so the cross-origin isolation
// headers (CORP/COOP/COEP) and CSP are deliberately left OFF — they govern
// no-cors embeds, not the CORS fetches the app makes, and enabling them risks
// breaking legitimate cross-origin consumption. HSTS/nosniff/frame-deny/
// referrer are safe here. (The HTML origins app.* and www.* get their own
// headers at the edge — see the hardening PR notes.)
app.use(
  "*",
  secureHeaders({
    strictTransportSecurity: "max-age=63072000; includeSubDomains",
    xContentTypeOptions: "nosniff",
    xFrameOptions: "DENY",
    referrerPolicy: "no-referrer",
    crossOriginResourcePolicy: false,
    crossOriginOpenerPolicy: false,
    crossOriginEmbedderPolicy: false,
    xXssProtection: false,
  })
);

// Type guard for D1 bindings without using any
const hasPrepare = (db: unknown): db is D1Database => {
  return !!db && typeof (db as { prepare?: unknown }).prepare === "function";
};

app.use("*", async (c, next) => {
  if (!hasPrepare(c.env.D1)) {
    console.error("D1 binding D1 is missing or invalid at runtime");
    return c.text("Server misconfigured: D1 binding missing", 500);
  }
  c.set("db", new DbService(c.env.D1));
  return next();
});

// Unauthenticated health/root endpoint. Must NOT call getAuth() here: this
// route is registered before the Clerk middleware runs, so getAuth() would
// throw and return a 500. Keep it a plain, side-effect-free 200.
app.get("/", (c) => c.text("Season Sprint API"));

// Public endpoint — no auth required
app.get("/seasons", async (c) => {
  try {
    const cached = await getCachedSeasons(c.env.D1);
    if (cached) {
      c.header("Cache-Control", "public, max-age=3600");
      return c.json(cached) satisfies Answer<SeasonsAnswer>;
    }
    const fresh = await scrapeAndStore(c.env.D1);
    c.header("Cache-Control", "public, max-age=3600");
    return c.json(fresh) satisfies Answer<SeasonsAnswer>;
  } catch {
    return c.json({ error: "Season data unavailable" }, 503);
  }
});

// Live stream — has its own auth via query param (must be before global auth)
app.route("/me/stream", stream);

// Auth middleware (Clerk + dev-token)
app.use("*", clerkOrDevToken);
app.use("*", resolveAuth);

// A leaked API key must stop working for good once it's revoked, so a key can't
// make other keys, open live connections or ask for the account's deletion.
app.use("/me/api-keys/*", refuseApiKeys);
app.use("/me/stream/token", refuseApiKeys);
app.use("/me/deletion-requests", refuseApiKeys);
app.use("/me/account-deletion", refuseApiKeys);
// Counts what people do on the website, not what scripts do.
app.use("/me/usage", refuseApiKeys);

// Authenticated routes
app.route("/me/records", records);
app.route("/me/api-keys", apiKeys);
app.route("/me/flags", flags);
app.route("/me/goals", goals);
app.route("/me/account-deletion", accountDeletion);
app.route("/me/badge-samples", badgeSamples);
app.route("/me/usage", usage);
app.route("/admin", admin);

// Only for installed apps that still have an old version of the website: it promises
// that an admin handles this. Now people use /me/account-deletion.
// Deletion requests — authenticated so the email is derived from the
// caller's own session, never taken from client input. Otherwise anyone
// could request deletion of someone else's account just by typing their
// email address. An admin actions the request manually via
// /admin/deletion-requests. (Users who can no longer sign in at all use the
// email fallback in the privacy policy instead — those still require manual
// identity verification by whoever processes them.)
app.post(
  "/me/deletion-requests",
  zValidator("json", CreateDeletionRequestInputSchema),
  async (c) => {
    const email = await getCurrentEmail(c);
    const { reason } = c.req.valid("json");
    const db = c.get("db");
    const request = await db.createDeletionRequest(c.get("auth").userId, email, reason);
    return c.json({ message: "Deletion request received", request }) satisfies Answer<CreateDeletionRequestAnswer>;
  }
);

// Stream token exchange — uses normal Clerk auth to issue a stream token
app.post("/me/stream/token", async (c) => {
  const { userId } = c.get("auth");
  const exp = Math.floor(Date.now() / 1000) + 300; // 5 min TTL
  const payload = `${userId}:${String(exp)}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(c.env.CLERK_SECRET_KEY),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payload)
  );
  const sigHex = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return c.json({ token: `${payload}:${sigHex}`, expiresIn: 300 }) satisfies Answer<StreamTokenAnswer>;
});

export { app };
export { UserStream } from "./durable-objects/UserStream";

/** Whether the wiki could be read. If not, scrapeAndStore answers with the saved copy. */
async function updateSeasons(d1: D1Database): Promise<boolean> {
  const started = Date.now();
  const { fetchedAt, seasons } = await scrapeAndStore(d1);
  return seasons.length > 0 && Date.parse(fetchedAt) >= started;
}

/** Whether every account that should be gone now is. */
async function deleteAccounts(env: Bindings, db: DbService): Promise<boolean> {
  // One after the other: in between, an account that's being deleted seems gone too.
  const due = await deleteDueAccounts(env, db).catch((err: unknown) => {
    console.error("[deleteDueAccounts] Failed:", err);
    return false;
  });
  const gone = await deleteGoneAccounts(env, db);
  return due && gone;
}

export default {
  fetch: (req: Request, env: Bindings, ctx: ExecutionContext) =>
    app.fetch(req, env, ctx),
  scheduled(
    _event: ScheduledEvent,
    env: Bindings,
    ctx: ExecutionContext
  ) {
    const db = new DbService(env.D1);
    ctx.waitUntil(updateSeasons(env.D1).then((ok) => (ok ? checkIn(env, "season-dates") : undefined)));
    ctx.waitUntil(deleteAccounts(env, db).then((ok) => (ok ? checkIn(env, "account-deletions") : undefined)));
    ctx.waitUntil(db.forgetDeletedAccounts().then(() => checkIn(env, "forget-deleted-ids")));
  },
};
