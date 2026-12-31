import { createD1Adapter } from "./d1Adapter";
import { Prisma, PrismaClient } from "../generated/prisma";
import type { BarChoice, CreateBadgeSampleInput, GameMode } from "@season-sprint/shared";
import { HTTPException } from "hono/http-exception";
import { isPlaceholder } from "../getEmail";

/** What is read of a score. The routes check `mode` and `bar` before they're saved; to Prisma they're any text. */
interface RecordRow {
  id: string;
  date: Date;
  winPoints: number;
  mode: GameMode;
  bar: BarChoice;
}
const RECORD_FIELDS = {
  id: true,
  date: true,
  winPoints: true,
  mode: true,
  bar: true,
} as const satisfies Record<keyof RecordRow, true>;

/** Whether a write failed because a row with the same unique values exists. */
const isUniqueViolation = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

/** Whether a write failed because a row it's about doesn't exist. */
const isMissingRow = (e: unknown) =>
  e instanceof Prisma.PrismaClientKnownRequestError && (e.code === "P2025" || e.code === "P2003");

/** The result of a write, or null if there's no such row. */
async function orNull<T>(write: Promise<T>): Promise<T | null> {
  try {
    return await write;
  } catch (e) {
    if (isMissingRow(e)) return null;
    throw e;
  }
}

/** A date as Prisma writes it, for SQL of our own. */
const sqlDate = (date: Date) => date.toISOString().replace("Z", "+00:00");

/** For somebody whose account was deleted while their sign-in still worked. */
const accountDeleted = () => new HTTPException(401, { message: "This account was deleted" });
const DAY_MS = 24 * 60 * 60 * 1000;

/** Records are keyed by day, stored as midnight UTC. */
function startOfDay(date: Date): Date {
  const day = new Date(date);
  day.setUTCHours(0, 0, 0, 0);
  return day;
}

export class DbService {
  private prisma: PrismaClient;

  constructor(private d1: D1Database) {
    this.prisma = new PrismaClient({
      adapter: createD1Adapter(d1),
    });
  }

  private async getOrCreateUserByClerkId(
    clerkUserId: string,
    userEmail: string
  ) {
    const where = { clerkUserId };
    let user = await this.prisma.user.findUnique({ where });
    if (!user) {
      // Checking for a deleted account and creating this one has to be one statement:
      // the account could be deleted in between. On a conflict, another request of this
      // new account got there first.
      await this.d1
        .prepare(
          `INSERT INTO "User" ("id", "clerkUserId", "email", "createdAt", "updatedAt")
           SELECT ?1, ?2, ?3, ?4, ?4
           WHERE NOT EXISTS (SELECT 1 FROM "DeletedAccount" WHERE "clerkUserId" = ?2)
           ON CONFLICT ("clerkUserId") DO NOTHING`
        )
        .bind(crypto.randomUUID(), clerkUserId, userEmail, sqlDate(new Date()))
        .run();
      user = await this.prisma.user.findUnique({ where });
      if (!user) throw accountDeleted();
    }
    // Only fill in a missing address here. One that changed comes in through
    // setUserEmail, and this one may be from just before that.
    if (isPlaceholder(user.email) && !isPlaceholder(userEmail)) {
      try {
        await this.prisma.user.update({ where: { id: user.id }, data: { email: userEmail } });
      } catch (e) {
        // Before migration 0013 another row may hold the address. Not worth
        // failing the user's save over.
        if (!isUniqueViolation(e)) throw e;
      }
    }
    return user;
  }

  /** The saved address, and when the account's row last changed. */
  async getUserEmail(clerkUserId: string) {
    return await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: { email: true, updatedAt: true },
    });
  }

  /** Also when it's the same: that marks it as checked. */
  async setUserEmail(clerkUserId: string, email: string) {
    await this.prisma.user.updateMany({ where: { clerkUserId }, data: { email } });
  }

  /** Save a day's score, replacing the one already there. */
  private async saveDay(userId: string, mode: string, day: Date, winPoints: number) {
    const where = { userId, mode, date: startOfDay(day) };
    const replace = async () => {
      const existing = await this.prisma.record.findFirst({ where, select: { id: true } });
      return existing
        ? ((await this.prisma.record.update({
            where: { id: existing.id },
            data: { winPoints },
            select: RECORD_FIELDS,
          })) as RecordRow)
        : null;
    };
    const replaced = await replace();
    if (replaced) return replaced;
    try {
      return (await this.prisma.record.create({
        data: { ...where, winPoints },
        select: RECORD_FIELDS,
      })) as RecordRow;
    } catch (e) {
      // Another device saved this day in the meantime: the later save wins.
      const retried = isUniqueViolation(e) ? await replace() : null;
      if (retried) return retried;
      throw e;
    }
  }

  async getUserRecords(clerkUserId: string, mode = "world-tour") {
    return (await this.prisma.record.findMany({
      where: {
        mode,
        User: {
          clerkUserId,
        },
      },
      select: RECORD_FIELDS,
      orderBy: {
        date: "desc",
      },
    })) as RecordRow[];
  }

  async createRecord(
    clerkUserId: string,
    userEmail: string,
    date: Date,
    winPoints: number,
    mode = "world-tour"
  ) {
    const user = await this.getOrCreateUserByClerkId(clerkUserId, userEmail);

    await this.prisma.record.create({
      data: {
        userId: user.id,
        date: new Date(date),
        winPoints,
        mode,
      },
    });
  }

  async upsertRecord(
    clerkUserId: string,
    userEmail: string,
    date: Date,
    winPoints: number,
    mode = "world-tour"
  ) {
    const user = await this.getOrCreateUserByClerkId(clerkUserId, userEmail);
    return await this.saveDay(user.id, mode, date, winPoints);
  }

  // Returns the deleted record's mode so callers can scope the live broadcast.
  async deleteRecordIfOwner(
    clerkUserId: string,
    recordId: string
  ): Promise<{ mode: string } | null> {
    const existing = await this.prisma.record.findFirst({
      where: {
        id: recordId,
        User: { clerkUserId },
      },
      select: { id: true, mode: true },
    });

    if (!existing) {
      return null;
    }

    await this.prisma.record.delete({ where: { id: recordId } });
    return { mode: existing.mode };
  }

  async deleteAllUserRecords(
    clerkUserId: string,
    mode = "world-tour"
  ): Promise<number> {
    const user = await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: { id: true },
    });

    if (!user) {
      return 0;
    }

    const result = await this.prisma.record.deleteMany({
      where: { userId: user.id, mode },
    });

    return result.count;
  }

  /** Saves all of these scores, or none if one can't be. */
  async bulkUpsertRecords(
    clerkUserId: string,
    userEmail: string,
    records: { date: Date; winPoints: number }[],
    mode = "world-tour"
  ) {
    if (records.length === 0) return [];

    const user = await this.getOrCreateUserByClerkId(clerkUserId, userEmail);
    // One statement, so either every score is saved or none is. On a day that's in
    // the list twice, the last one counts.
    const byDay = new Map(records.map((r) => [sqlDate(startOfDay(r.date)), r.winPoints]));
    const rows = [...byDay].map(([date, winPoints]) => ({ id: crypto.randomUUID(), date, winPoints }));
    const { results } = await this.d1
      .prepare(
        `INSERT INTO "Record" ("id", "userId", "mode", "date", "winPoints", "createdAt", "updatedAt")
         SELECT value ->> 'id', ?1, ?2, value ->> 'date', value ->> 'winPoints', ?3, ?3
         FROM json_each(?4) WHERE true
         ON CONFLICT ("userId", "mode", "date")
         DO UPDATE SET "winPoints" = excluded."winPoints", "updatedAt" = excluded."updatedAt"
         RETURNING "id", "date", "winPoints", "mode", "bar"`
      )
      .bind(user.id, mode, sqlDate(new Date()), JSON.stringify(rows))
      .all<Omit<RecordRow, "date"> & { date: string }>();
    return results.map((r) => ({ ...r, date: new Date(r.date) }));
  }

  // ── API Keys ──────────────────────────────────────────────────────────────

  async getUserByApiKeyHash(
    keyHash: string
  ): Promise<{ clerkUserId: string; email: string } | null> {
    const apiKey = await this.prisma.apiKey.findUnique({
      where: { keyHash },
      select: {
        revokedAt: true,
        User: { select: { clerkUserId: true, email: true } },
      },
    });

    if (!apiKey || apiKey.revokedAt) return null;
    return { clerkUserId: apiKey.User.clerkUserId, email: apiKey.User.email };
  }

  async createApiKey(
    clerkUserId: string,
    email: string,
    name: string,
    keyHash: string,
    keyPrefix: string
  ) {
    const user = await this.getOrCreateUserByClerkId(clerkUserId, email);
    return await this.prisma.apiKey.create({
      data: { name, keyHash, keyPrefix, userId: user.id },
      select: { id: true, name: true, keyPrefix: true, createdAt: true },
    });
  }

  async listApiKeys(clerkUserId: string) {
    return await this.prisma.apiKey.findMany({
      where: {
        User: { clerkUserId },
        revokedAt: null,
      },
      select: { id: true, name: true, keyPrefix: true, createdAt: true },
      orderBy: { createdAt: "desc" },
    });
  }

  async revokeApiKey(
    clerkUserId: string,
    keyId: string
  ): Promise<boolean> {
    const existing = await this.prisma.apiKey.findFirst({
      where: { id: keyId, User: { clerkUserId }, revokedAt: null },
      select: { id: true },
    });

    if (!existing) return false;

    await this.prisma.apiKey.update({
      where: { id: keyId },
      data: { revokedAt: new Date() },
    });
    return true;
  }

  // ── Goals ─────────────────────────────────────────────────────────────────

  /** Goal rank per mode; a mode without one is left out. */
  async getGoals(clerkUserId: string): Promise<Record<string, string>> {
    const rows = await this.prisma.goal.findMany({ where: { User: { clerkUserId } } });
    return Object.fromEntries(rows.map((g) => [g.mode, g.badge]));
  }

  async setGoal(clerkUserId: string, userEmail: string, mode: string, badge: string) {
    const { id: userId } = await this.getOrCreateUserByClerkId(clerkUserId, userEmail);
    await this.prisma.goal.upsert({
      where: { userId_mode: { userId, mode } },
      update: { badge },
      create: { userId, mode, badge },
    });
  }

  // ── Records ───────────────────────────────────────────────────────────────

  /** Returns null if it isn't the caller's, "day-taken" if the new date has a score. */
  async updateRecordIfOwner(
    clerkUserId: string,
    recordId: string,
    updates: { date?: Date; winPoints?: number; bar?: BarChoice }
  ) {
    // Verify ownership by joining to the related User via clerkUserId
    const existing = await this.prisma.record.findFirst({
      where: {
        id: recordId,
        User: { clerkUserId },
      },
      select: { id: true },
    });

    if (!existing) {
      return null;
    }

    const data: { date?: Date; winPoints?: number; bar?: BarChoice } = {};
    if (updates.date instanceof Date) {
      data.date = startOfDay(updates.date);
    }
    if (typeof updates.winPoints === "number") {
      data.winPoints = updates.winPoints;
    }
    if (updates.bar !== undefined) {
      data.bar = updates.bar;
    }

    try {
      return (await this.prisma.record.update({
        where: { id: recordId },
        data,
        select: RECORD_FIELDS,
      })) as RecordRow;
    } catch (e) {
      if (isUniqueViolation(e)) return "day-taken" as const;
      throw e;
    }
  }

  // ── Feature flags ─────────────────────────────────────────────────────────

  /** Resolve every flag for a user: per-user override wins over the global default. */
  async getResolvedFlags(clerkUserId: string): Promise<Record<string, boolean>> {
    const flags = await this.prisma.featureFlag.findMany({
      select: { key: true, enabledGlobally: true },
    });

    const user = await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: { id: true },
    });

    const overrides = user
      ? await this.prisma.userFlagOverride.findMany({
          where: { userId: user.id },
          select: { flagKey: true, enabled: true },
        })
      : [];
    const overrideMap = new Map(overrides.map((o) => [o.flagKey, o.enabled]));

    const resolved: Record<string, boolean> = {};
    for (const flag of flags) {
      resolved[flag.key] = overrideMap.has(flag.key)
        ? Boolean(overrideMap.get(flag.key))
        : flag.enabledGlobally;
    }
    return resolved;
  }

  async isUserAdmin(clerkUserId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: { isAdmin: true },
    });
    return Boolean(user?.isAdmin);
  }

  async listFlags() {
    return await this.prisma.featureFlag.findMany({
      select: { key: true, description: true, enabledGlobally: true },
      orderBy: { key: "asc" },
    });
  }

  /** Without a description, an existing flag keeps the one it has. */
  async createFlag(key: string, description?: string) {
    return await this.prisma.featureFlag.upsert({
      where: { key },
      update: description ? { description } : {},
      create: { key, description },
      select: { key: true, description: true, enabledGlobally: true },
    });
  }

  async setFlagGlobal(key: string, enabledGlobally: boolean) {
    return await orNull(
      this.prisma.featureFlag.update({
        where: { key },
        data: { enabledGlobally },
        select: { key: true, description: true, enabledGlobally: true },
      })
    );
  }

  /** Look up users by an email substring, including their per-flag overrides. */
  async searchUsersByEmail(query: string) {
    return await this.prisma.user.findMany({
      where: { email: { contains: query } },
      select: {
        id: true,
        clerkUserId: true,
        email: true,
        isAdmin: true,
        flagOverrides: { select: { flagKey: true, enabled: true } },
      },
      orderBy: { email: "asc" },
      take: 25,
    });
  }

  async setUserOverride(userId: string, flagKey: string, enabled: boolean) {
    return await orNull(
      this.prisma.userFlagOverride.upsert({
        where: { userId_flagKey: { userId, flagKey } },
        update: { enabled },
        create: { userId, flagKey, enabled },
        select: { userId: true, flagKey: true, enabled: true },
      })
    );
  }

  async clearUserOverride(userId: string, flagKey: string): Promise<boolean> {
    const result = await this.prisma.userFlagOverride.deleteMany({
      where: { userId, flagKey },
    });
    return result.count > 0;
  }

  async setUserAdmin(userId: string, isAdmin: boolean) {
    return await orNull(
      this.prisma.user.update({
        where: { id: userId },
        data: { isAdmin },
        select: { id: true, email: true, isAdmin: true },
      })
    );
  }

  // ── Deletion requests ────────────────────────────────────────────────────

  async createDeletionRequest(clerkUserId: string, email: string, reason?: string) {
    if (await this.prisma.deletedAccount.findUnique({ where: { clerkUserId } })) throw accountDeleted();
    return await this.prisma.deletionRequest.create({
      data: { clerkUserId, email, reason },
      select: { id: true, email: true, reason: true, createdAt: true },
    });
  }

  /** When the account will be deleted, or null if it won't. */
  async getScheduledDeletion(clerkUserId: string): Promise<Date | null> {
    const request = await this.prisma.deletionRequest.findFirst({
      where: { clerkUserId, deleteAfter: { not: null } },
      select: { deleteAfter: true },
    });
    return request?.deleteAfter ?? null;
  }

  /**
   * Has the account deleted after a date. If that was already so, the first date stays.
   * Replaces requests without a date, which an admin could act on sooner. `isNew`: it
   * wasn't going to be deleted yet.
   */
  async scheduleDeletion(clerkUserId: string, email: string, deleteAfter: Date, reason?: string) {
    const [added] = await this.d1.batch([
      // One statement, so asking twice at once makes one request.
      this.d1
        .prepare(
          `INSERT INTO "DeletionRequest" ("id", "clerkUserId", "email", "reason", "createdAt", "deleteAfter")
           SELECT ?1, ?2, ?3, ?4, ?5, ?6
           WHERE NOT EXISTS (SELECT 1 FROM "DeletedAccount" WHERE "clerkUserId" = ?2)
             AND NOT EXISTS (SELECT 1 FROM "DeletionRequest" WHERE "clerkUserId" = ?2 AND "deleteAfter" IS NOT NULL)`
        )
        .bind(crypto.randomUUID(), clerkUserId, email, reason ?? null, sqlDate(new Date()), sqlDate(deleteAfter)),
      this.d1
        .prepare(`DELETE FROM "DeletionRequest" WHERE "clerkUserId" = ? AND "deleteAfter" IS NULL`)
        .bind(clerkUserId),
    ]);
    const request = await this.prisma.deletionRequest.findFirst({
      where: { clerkUserId, deleteAfter: { not: null } },
      select: { id: true, deleteAfter: true },
    });
    if (!request?.deleteAfter) throw accountDeleted();
    return { id: request.id, deleteAfter: request.deleteAfter, isNew: added.meta.changes > 0 };
  }

  /**
   * Returns whether there was one to cancel. Ask the ledger first: it knows whether it's
   * too late (utils/deletionLedger.ts).
   */
  async cancelScheduledDeletion(clerkUserId: string, createdBefore = new Date()): Promise<boolean> {
    const { count } = await this.prisma.deletionRequest.deleteMany({
      where: { clerkUserId, deleteAfter: { not: null }, createdAt: { lte: createdBefore } },
    });
    return count > 0;
  }

  /** All requests with a date. */
  async scheduledDeletions() {
    const { results } = await this.d1
      .prepare(
        `SELECT "id", "clerkUserId", "email", "deleteAfter" FROM "DeletionRequest"
         WHERE "deleteAfter" IS NOT NULL AND "clerkUserId" IS NOT NULL`
      )
      .all<{ id: string; clerkUserId: string; email: string; deleteAfter: string }>();
    return results.map((r) => ({ ...r, deleteAfter: new Date(r.deleteAfter) }));
  }

  /** Puts back a request that restoring the database removed. */
  async putBackDeletion(request: { id: string; clerkUserId: string; email: string; deleteAfter: Date }): Promise<void> {
    await this.prisma.deletionRequest.upsert({
      where: { id: request.id },
      create: request,
      update: { deleteAfter: request.deleteAfter },
    });
  }

  async removeDeletionRequest(id: string): Promise<void> {
    await this.prisma.deletionRequest.deleteMany({ where: { id } });
  }

  /** How many runs of the job this database knows of. 0 if it's from before they were counted. */
  async getGuardRuns(): Promise<number> {
    try {
      return (await this.d1.prepare(`SELECT "runs" FROM "DeletionGuard" WHERE "id" = 1`).first<number>("runs")) ?? 0;
    } catch (err) {
      if (err instanceof Error && err.message.includes("no such table")) return 0;
      throw err;
    }
  }

  async setGuardRuns(runs: number): Promise<void> {
    await this.d1
      .prepare(`INSERT INTO "DeletionGuard" ("id", "runs") VALUES (1, ?1) ON CONFLICT ("id") DO UPDATE SET "runs" = ?1`)
      .bind(runs)
      .run();
  }

  /** Whether an account was deleted in the last day or so. */
  async wasDeleted(clerkUserId: string): Promise<boolean> {
    return (await this.prisma.deletedAccount.count({ where: { clerkUserId } })) > 0;
  }

  /**
   * Requests whose date has passed, by a minute so that no cancelling is under way.
   * In any order: ones that keep failing mustn't hold up the rest.
   */
  async dueDeletions(limit: number): Promise<string[]> {
    const { results } = await this.d1
      .prepare(`SELECT "id" FROM "DeletionRequest" WHERE "deleteAfter" < ? ORDER BY random() LIMIT ?`)
      .bind(sqlDate(new Date(Date.now() - 60_000)), limit)
      .all<{ id: string }>();
    return results.map((r) => r.id);
  }

  async listDeletionRequests() {
    return await this.prisma.deletionRequest.findMany({
      orderBy: { createdAt: "desc" },
    });
  }

  async getDeletionRequest(id: string) {
    return await this.prisma.deletionRequest.findUnique({ where: { id } });
  }

  /** Every account that saved something. */
  async listAccounts() {
    const accounts = await this.prisma.user.findMany({
      select: { id: true, clerkUserId: true, email: true, isAdmin: true, createdAt: true, _count: { select: { records: true } } },
      orderBy: { createdAt: "asc" },
    });
    return accounts.map(({ _count, ...account }) => ({ ...account, scores: _count.records }));
  }

  /** An account and how much it holds, or null if it never saved anything. */
  async describeAccount(clerkUserId: string) {
    return await this.prisma.user.findUnique({
      where: { clerkUserId },
      select: {
        email: true,
        isAdmin: true,
        createdAt: true,
        _count: { select: { records: true, goals: true, apiKeys: true, badgeSamples: true } },
      },
    });
  }

  /**
   * Deletes an account with everything it holds and its deletion requests, and makes sure
   * it can't be made again: all of it or nothing. Never an admin's. Returns whether there
   * was an account.
   */
  async deleteAccount(clerkUserId: string, requestId: string): Promise<boolean> {
    const [, deleted] = await this.d1.batch([
      this.d1
        .prepare(
          `INSERT INTO "DeletedAccount" ("clerkUserId", "requestId", "deletedAt")
           SELECT ?1, ?2, ?3
           WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE "clerkUserId" = ?1 AND "isAdmin")
           ON CONFLICT ("clerkUserId") DO NOTHING`
        )
        .bind(clerkUserId, requestId, sqlDate(new Date())),
      // The scores, goals, API keys, badge pictures and overrides go with it.
      this.d1.prepare(`DELETE FROM "User" WHERE "clerkUserId" = ? AND NOT "isAdmin" RETURNING "id"`).bind(clerkUserId),
      this.d1
        .prepare(
          `DELETE FROM "DeletionRequest" WHERE "clerkUserId" = ?1
           AND NOT EXISTS (SELECT 1 FROM "User" WHERE "clerkUserId" = ?1)`
        )
        .bind(clerkUserId),
    ]);
    if (await this.isUserAdmin(clerkUserId)) throw new Error("became an admin meanwhile");
    return deleted.results.length > 0;
  }

  /** Forgets the IDs of accounts deleted over a day ago. The privacy policy promises this. */
  async forgetDeletedAccounts(): Promise<void> {
    await this.d1
      .prepare(`DELETE FROM "DeletedAccount" WHERE "deletedAt" < ?`)
      .bind(sqlDate(new Date(Date.now() - DAY_MS)))
      .run();
  }

  /** Whether an account was deleted through this request, in the last day or so. */
  async wasDeletedThrough(requestId: string): Promise<boolean> {
    return (await this.prisma.deletedAccount.count({ where: { requestId } })) > 0;
  }

  /** Not one that is waiting for its date: the person was told that it will happen. */
  async dismissDeletionRequest(id: string): Promise<boolean> {
    const result = await this.prisma.deletionRequest.deleteMany({
      where: { id, OR: [{ deleteAfter: null }, { deleteAfter: { lte: new Date() } }] },
    });
    return result.count > 0;
  }

  // ── Badge samples (opt-in, see shared/badgeSamples.ts) ────────────────────

  async createBadgeSample(
    clerkUserId: string,
    userEmail: string,
    data: Omit<CreateBadgeSampleInput, "consent">
  ) {
    const user = await this.getOrCreateUserByClerkId(clerkUserId, userEmail);
    return await this.prisma.badgeSample.create({
      data: { ...data, userId: user.id },
      select: { id: true, createdAt: true },
    });
  }

  async countRecentBadgeSamples(clerkUserId: string, since: Date) {
    return await this.prisma.badgeSample.count({
      where: { User: { clerkUserId }, createdAt: { gte: since } },
    });
  }

  async countBadgeSamples(clerkUserId: string) {
    return await this.prisma.badgeSample.count({ where: { User: { clerkUserId } } });
  }

  async deleteBadgeSamples(clerkUserId: string): Promise<number> {
    const user = await this.prisma.user.findUnique({ where: { clerkUserId } });
    if (!user) return 0;
    const result = await this.prisma.badgeSample.deleteMany({ where: { userId: user.id } });
    return result.count;
  }

  /** Sample metadata (no image), newest first. */
  async listBadgeSamples(opts: {
    limit: number;
    before?: Date;
    since?: Date;
    kind?: string;
    mode?: string;
    reviewed?: boolean;
  }) {
    const createdAt: { lt?: Date; gte?: Date } = {};
    if (opts.before) createdAt.lt = opts.before;
    if (opts.since) createdAt.gte = opts.since;
    return await this.prisma.badgeSample.findMany({
      where: {
        ...(opts.before || opts.since ? { createdAt } : {}),
        ...(opts.kind ? { kind: opts.kind } : {}),
        ...(opts.mode ? { mode: opts.mode } : {}),
        ...(opts.reviewed === undefined
          ? {}
          : opts.reviewed
            ? { reviewedAt: { not: null } }
            : { reviewedAt: null }),
      },
      omit: { image: true },
      orderBy: { createdAt: "desc" },
      take: opts.limit,
    });
  }

  async getBadgeSampleImage(id: string) {
    return await this.prisma.badgeSample.findUnique({
      where: { id },
      select: { image: true, imageType: true },
    });
  }

  async reviewBadgeSample(id: string, reviewLabel: string | null, reviewInvalid: boolean) {
    const result = await this.prisma.badgeSample.updateMany({
      where: { id },
      data: {
        reviewLabel,
        reviewInvalid,
        reviewedAt: reviewLabel === null && !reviewInvalid ? null : new Date(),
      },
    });
    return result.count > 0;
  }
}

