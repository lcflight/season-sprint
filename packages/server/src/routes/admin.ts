import { Hono, type Context, type MiddlewareHandler } from "hono";
import { zValidator } from "@hono/zod-validator";
import {
  CreateFlagInputSchema,
  ToggleFlagInputSchema,
  SetUserOverrideInputSchema,
  SetUserAdminInputSchema,
  ReviewBadgeSampleInputSchema,
  DeleteAccountInputSchema,
} from "@season-sprint/shared";
import type {
  AccountToDelete,
  BadgeMetrics,
  BadgeSampleInfo,
  ClearUserOverrideAnswer,
  DeleteAccountAnswer,
  DeletionRequestInfo,
  DeletionsPause,
  DeleteGoneAccountAnswer,
  GoneAccount,
  DismissDeletionRequestAnswer,
  Flag,
  FoundUser,
  ReviewBadgeSampleAnswer,
  SetUserAdminAnswer,
  SetUserOverrideAnswer,
  UsageCounts,
  UsageStats,
} from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import { requireAdmin, allowlist } from "../middleware/admin";
import { refuseApiKeys } from "../middleware/auth";
import { audit } from "../utils/audit";
import { badgeMetrics } from "../utils/badgeMetrics";
import { describePause, isStillWanted, mayDelete, resumeDeletions } from "../utils/deletionGuard";
import { askLedger } from "../utils/deletionLedger";
import { removeAccount } from "../utils/removeAccount";
import { usageStats, usageStatsWithAdmins } from "../utils/usageStats";
import { usageCounts } from "../utils/usageCounts";
import { deleteGoneAccount, findGoneAccounts } from "../utils/goneAccounts";

const admin = new Hono<Env>();

// Every route here is admin-only.
admin.use("*", requireAdmin);

// An admin's API key only reaches the badge samples, which Badge Lab uses. The
// rest, such as making someone an admin, needs the admin to be signed in.
const API_KEY_PATHS = /^\/admin\/badge-(samples|metrics)(\/|$)/;
const limitApiKeys: MiddlewareHandler<Env> = (c, next) =>
  API_KEY_PATHS.test(c.req.path) ? next() : refuseApiKeys(c, next);
admin.use("*", limitApiKeys);

// ── Stats ─────────────────────────────────────────────────────────────────

/** ?admins=1: their own use counts too. */
const withAdmins = (c: Context<Env>) => c.req.query("admins") === "1";

admin.get("/stats", async (c) => {
  const count = withAdmins(c) ? usageStatsWithAdmins : usageStats;
  return c.json(await count(c.env.D1, allowlist(c.env))) satisfies Answer<UsageStats>;
});

admin.get("/usage", async (c) => {
  return c.json(await usageCounts(c.env.D1, withAdmins(c))) satisfies Answer<UsageCounts>;
});

// ── Flags ─────────────────────────────────────────────────────────────────

admin.get("/flags", async (c) => {
  return c.json(await c.get("db").listFlags()) satisfies Answer<Flag[]>;
});

admin.post("/flags", zValidator("json", CreateFlagInputSchema), async (c) => {
  const { key, description } = c.req.valid("json");
  const flag = await c.get("db").createFlag(key, description);
  audit(c, "flag.create", { key });
  return c.json(flag) satisfies Answer<Flag>;
});

admin.patch("/flags/:key", zValidator("json", ToggleFlagInputSchema), async (c) => {
  const key = c.req.param("key");
  const { enabledGlobally } = c.req.valid("json");
  const flag = await c.get("db").setFlagGlobal(key, enabledGlobally);
  if (!flag) return c.text("Not found", 404);
  audit(c, "flag.setGlobal", { key, enabledGlobally });
  return c.json(flag) satisfies Answer<Flag>;
});

// ── Users & per-user overrides ──────────────────────────────────────────────

admin.get("/users", async (c) => {
  const email = c.req.query("email") ?? "";
  const allow = allowlist(c.env);
  const users = await c.get("db").searchUsersByEmail(email);
  // `allowlisted` users are admins via the env allowlist regardless of the DB
  // isAdmin flag (see isAdmin()), so the UI greys out their admin toggle.
  // clerkUserId is only needed for that match — drop it from the response.
  return c.json(
    users.map(({ clerkUserId, ...u }) => ({
      ...u,
      allowlisted: allow.has(clerkUserId),
    }))
  ) satisfies Answer<FoundUser[]>;
});

admin.put(
  "/users/:userId/flags/:flagKey",
  zValidator("json", SetUserOverrideInputSchema),
  async (c) => {
    const userId = c.req.param("userId");
    const flagKey = c.req.param("flagKey");
    const { enabled } = c.req.valid("json");
    const override = await c.get("db").setUserOverride(userId, flagKey, enabled);
    if (!override) return c.text("Not found", 404);
    audit(c, "user.flag.override.set", { userId, flagKey, enabled });
    return c.json(override) satisfies Answer<SetUserOverrideAnswer>;
  }
);

admin.delete("/users/:userId/flags/:flagKey", async (c) => {
  const userId = c.req.param("userId");
  const flagKey = c.req.param("flagKey");
  const cleared = await c.get("db").clearUserOverride(userId, flagKey);
  audit(c, "user.flag.override.clear", { userId, flagKey, cleared });
  return c.json({ cleared }) satisfies Answer<ClearUserOverrideAnswer>;
});

admin.patch("/users/:userId", zValidator("json", SetUserAdminInputSchema), async (c) => {
  const userId = c.req.param("userId");
  const { isAdmin } = c.req.valid("json");
  const user = await c.get("db").setUserAdmin(userId, isAdmin);
  if (!user) return c.text("Not found", 404);
  audit(c, "user.setAdmin", { userId, isAdmin });
  return c.json(user) satisfies Answer<SetUserAdminAnswer>;
});

// ── Deletion requests ────────────────────────────────────────────────────

admin.get("/deletion-requests", async (c) => {
  return c.json(await c.get("db").listDeletionRequests()) satisfies Answer<DeletionRequestInfo[]>;
});

admin.delete("/deletion-requests/:id", async (c) => {
  const id = c.req.param("id");
  const db = c.get("db");
  const request = await db.getDeletionRequest(id);
  // The ledger first, as when people cancel it themselves.
  if (request?.clerkUserId && request.deleteAfter) {
    const { done } = request.deleteAfter > new Date() ? { done: false } : await askLedger(c.env, { do: "forget", userId: request.clerkUserId });
    if (!done) return c.json({ dismissed: false }) satisfies Answer<DismissDeletionRequestAnswer>;
  }
  const dismissed = await db.dismissDeletionRequest(id);
  audit(c, "deletionRequest.dismiss", { id });
  return c.json({ dismissed }) satisfies Answer<DismissDeletionRequestAnswer>;
});

/** Who a request is about. The account is null if it was made before requests said so. */
async function requestedAccount(c: Context<Env>, id: string) {
  const db = c.get("db");
  const request = await db.getDeletionRequest(id);
  if (!request) return null;
  const { email, clerkUserId, deleteAfter } = request;
  const waiting = !!deleteAfter && deleteAfter > new Date();
  if (!clerkUserId) return { email, waiting, scheduled: false, account: null };
  const saved = await db.describeAccount(clerkUserId);
  const isAdmin = allowlist(c.env).has(clerkUserId) || !!saved?.isAdmin;
  return { email, waiting, scheduled: !!deleteAfter, account: { clerkUserId, saved, isAdmin } };
}

const PAUSED = "Deletions are paused, as the database looks restored. Resume them first";
const UNKNOWN_ACCOUNT = "This request doesn't say which account it's about";

admin.get("/deletion-requests/:id/account", async (c) => {
  const found = await requestedAccount(c, c.req.param("id"));
  if (!found) return c.text("Not found", 404);
  if (!found.account) return c.text(UNKNOWN_ACCOUNT, 409);
  const { saved, isAdmin } = found.account;
  return c.json({
    isAdmin,
    saved: saved && {
      email: saved.email,
      createdAt: saved.createdAt,
      scores: saved._count.records,
      goals: saved._count.goals,
      apiKeys: saved._count.apiKeys,
      badgePictures: saved._count.badgeSamples,
    },
  }) satisfies Answer<AccountToDelete>;
});

admin.post("/deletion-requests/:id/delete-account", zValidator("json", DeleteAccountInputSchema), async (c) => {
  const id = c.req.param("id");
  const found = await requestedAccount(c, id);
  if (!found) {
    // Asked again because the answer got lost: say how it went.
    if (await c.get("db").wasDeletedThrough(id)) {
      return c.json({ signIn: "deleted", data: "deleted", emailed: false }) satisfies Answer<DeleteAccountAnswer>;
    }
    return c.text("Not found", 404);
  }
  if (!found.account) return c.text(UNKNOWN_ACCOUNT, 409);
  const { clerkUserId, isAdmin } = found.account;
  if (isAdmin) return c.text("Admin accounts can't be deleted", 409);
  if (found.waiting) return c.text("They can still change their mind", 409);
  if (c.req.valid("json").email.toLowerCase() !== found.email.trim().toLowerCase()) {
    return c.text("That isn't the address in the request", 400);
  }
  if (!(await mayDelete(c.env, c.get("db")))) return c.text(PAUSED, 409);
  if (found.scheduled && !(await isStillWanted(c.env, clerkUserId, id))) return c.text("They cancelled this", 409);

  const result = await removeAccount(c.env, c.get("db"), { id, email: found.email }, clerkUserId);
  audit(c, "account.delete", { requestId: id, clerkUserId, ...result });
  return c.json(result) satisfies Answer<DeleteAccountAnswer>;
});

// ── Pausing deletions after a restore (utils/deletionGuard.ts) ─────────────

admin.get("/deletions-pause", async (c) => {
  const { pausedAt, cameBack, lost } = await describePause(c.env, c.get("db"));
  return c.json({
    pausedAt,
    cameBack: cameBack.map(({ id, email, hasSignIn }) => ({ id, email, hasSignIn })),
    lost: lost.map(({ requestId, email, deleteAfter }) => ({ id: requestId, email, deleteAfter })),
  }) satisfies Answer<DeletionsPause>;
});

admin.post("/deletions-pause/resume", async (c) => {
  if (!(await resumeDeletions(c.env, c.get("db")))) return c.text("Clerk didn't answer. Try again in a moment", 503);
  audit(c, "deletions.resume");
  return c.json({ pausedAt: null, cameBack: [], lost: [] }) satisfies Answer<DeletionsPause>;
});

// ── Accounts whose sign-in is gone ────────────────────────────────────────

admin.get("/gone-accounts", async (c) => {
  const gone = await findGoneAccounts(c.env, c.get("db"));
  return c.json(
    gone.map(({ id, email, createdAt, scores, isAdmin }) => ({ id, email, createdAt, scores, isAdmin }))
  ) satisfies Answer<GoneAccount[]>;
});

admin.post("/gone-accounts/:id/delete", async (c) => {
  const db = c.get("db");
  const account = (await findGoneAccounts(c.env, db)).find((a) => a.id === c.req.param("id"));
  if (!account) return c.json({ deleted: false }) satisfies Answer<DeleteGoneAccountAnswer>;
  if (account.isAdmin) return c.text("Admin accounts can't be deleted", 409);
  if (!(await mayDelete(c.env, db))) return c.text(PAUSED, 409);
  const deleted = await deleteGoneAccount(c.env, db, account.clerkUserId);
  audit(c, "account.deleteGone", { clerkUserId: account.clerkUserId, deleted });
  return c.json({ deleted }) satisfies Answer<DeleteGoneAccountAnswer>;
});

// ── Badge samples (Badge Lab) ─────────────────────────────────────────────

/** A stable, non-reversible tag for a user, so the lab can group without IDs. */
async function userTag(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`badge-lab:${userId}`));
  return Array.from(new Uint8Array(digest).slice(0, 4))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const modeParam = (v: string | undefined) =>
  v === "world-tour" || v === "ranked" ? v : undefined;

function parseDateParam(v: string | undefined): Date | undefined {
  if (!v) return undefined;
  const d = new Date(v);
  return isNaN(d.getTime()) ? undefined : d;
}

admin.get("/badge-samples", async (c) => {
  const limit = Math.min(200, Math.max(1, Number(c.req.query("limit")) || 50));
  const reviewedQ = c.req.query("reviewed");
  const rows = await c.get("db").listBadgeSamples({
    limit,
    before: parseDateParam(c.req.query("before")),
    kind: c.req.query("kind") || undefined,
    mode: modeParam(c.req.query("mode")),
    reviewed: reviewedQ === "yes" ? true : reviewedQ === "no" ? false : undefined,
  });
  const tags = new Map<string, string>();
  for (const r of rows) if (!tags.has(r.userId)) tags.set(r.userId, await userTag(r.userId));
  return c.json(rows.map(({ userId, ...r }) => ({ ...r, user: tags.get(userId) }))) satisfies Answer<BadgeSampleInfo[]>;
});

admin.get("/badge-samples/:id/image", async (c) => {
  const row = await c.get("db").getBadgeSampleImage(c.req.param("id"));
  if (!row) return c.text("Not found", 404);
  const bin = Uint8Array.from(atob(row.image), (ch) => ch.charCodeAt(0));
  return c.body(bin, 200, {
    "Content-Type": row.imageType,
    "Cache-Control": "private, max-age=86400",
  });
});

admin.patch(
  "/badge-samples/:id",
  zValidator("json", ReviewBadgeSampleInputSchema),
  async (c) => {
    const id = c.req.param("id");
    const { reviewLabel, reviewInvalid } = c.req.valid("json");
    const ok = await c.get("db").reviewBadgeSample(id, reviewInvalid ? null : reviewLabel, !!reviewInvalid);
    if (!ok) return c.text("Not found", 404);
    audit(c, "badgeSample.review", { id, reviewLabel, reviewInvalid: !!reviewInvalid });
    return c.json({ ok }) satisfies Answer<ReviewBadgeSampleAnswer>;
  }
);

admin.get("/badge-metrics", async (c) => {
  const days = Math.min(365, Math.max(1, Number(c.req.query("days")) || 30));
  const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const mode = modeParam(c.req.query("mode"));
  const rows = await c.get("db").listBadgeSamples({ limit: 20000, since, mode });
  return c.json({ days, mode: mode ?? "all", ...badgeMetrics(rows) }) satisfies Answer<BadgeMetrics>;
});

export default admin;
