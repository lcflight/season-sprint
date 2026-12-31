import { clerkMiddleware, getAuth } from "@clerk/hono";
import type { Env } from "../index";
import type { Context, MiddlewareHandler } from "hono";
import { hashApiKey, isApiKey } from "../utils/apiKey";

/**
 * Clerk middleware that skips itself when a dev auth token or API key is present.
 */
const clerk = clerkMiddleware();

/**
 * The DEV_AUTH_TOKEN bypass skips Clerk entirely, so it must NEVER be honored
 * in production. Fail closed: the bypass is enabled ONLY when ENVIRONMENT is
 * explicitly "development" AND a dev token is configured. A missing, typoed, or
 * unexpected ENVIRONMENT value therefore disables the bypass rather than
 * enabling it. (The token also lives only in the gitignored .dev.vars, so it is
 * absent from production deploys to begin with — this is belt-and-braces.)
 */
const devTokenEnabled = (c: { env: Env["Bindings"] }) =>
  c.env.ENVIRONMENT.toLowerCase() === "development" && !!c.env.DEV_AUTH_TOKEN;

export const clerkOrDevToken: MiddlewareHandler<Env> = async (c, next) => {
  const header = c.req.header("Authorization") ?? "";
  if (
    (devTokenEnabled(c) && header === c.env.DEV_AUTH_TOKEN) ||
    isApiKey(header)
  ) {
    return next();
  }
  return clerk(c, next);
};

/**
 * Resolves the authenticated user. Supports Clerk, dev-token, and API key auth.
 * Returns 401 if no valid auth is found.
 */
export const resolveAuth: MiddlewareHandler<Env> = async (c, next) => {
  const authFromHeader = c.req.header("Authorization") ?? "";

  // 1. Dev token (non-production only — see devTokenEnabled)
  if (devTokenEnabled(c) && authFromHeader === c.env.DEV_AUTH_TOKEN) {
    c.set("auth", { userId: c.env.DEV_USER_ID ?? "the-dev-user-id" });
    return next();
  }

  // 2. API key (sk_...)
  if (isApiKey(authFromHeader)) {
    const db = c.get("db");
    const hash = await hashApiKey(authFromHeader);
    const user = await db.getUserByApiKeyHash(hash);
    if (!user) {
      return c.text("Unauthorized", 401);
    }
    // Coerce empty/null email to undefined so getEmail's `if (cachedEmail)`
    // check is unambiguous. We deliberately do NOT fall through to a Clerk
    // lookup here — see getEmail.ts for the fallback chain.
    c.set("auth", {
      userId: user.clerkUserId,
      email: user.email || undefined,
      viaApiKey: true,
    });
    return next();
  }

  // 3. Clerk
  const auth = getAuth(c);

  // Only someone signed in: Clerk also vouches for apps' tokens and its own API
  // keys, which carry a user too but weren't given full access to the account.
  // (Its types claim this is always a session.)
  const kind: string = auth.tokenType;
  if (kind !== "session_token" || !auth.isAuthenticated || !auth.userId) {
    return c.text("Unauthorized", 401);
  }

  c.set("auth", { userId: auth.userId });
  return next();
};

const RECENT_MINUTES = 10;

/**
 * Whether they typed their password or a code from their email in the last few minutes,
 * so it isn't just somebody at a computer that was left signed in.
 */
export const recentlyVerified = (c: Context<Env>): boolean =>
  (devTokenEnabled(c) && c.req.header("Authorization") === c.env.DEV_AUTH_TOKEN) ||
  getAuth(c).has({ reverification: { level: "first_factor", afterMinutes: RECENT_MINUTES } });

/** For what only the signed-in person may do, not a script holding their key. */
export const refuseApiKeys: MiddlewareHandler<Env> = async (c, next) => {
  if (c.get("auth").viaApiKey) {
    return c.text("Not available with an API key", 403);
  }
  return next();
};
