import { createClerkClient } from "@clerk/backend";
import type { Env } from "../index";
import type { DbService } from "../services/db";
import { allowlist } from "../middleware/admin";
import { auditAs } from "./audit";
import { mayDelete } from "./deletionGuard";
import { isNotFound } from "./deleteSignIn";
import { accountsWaiting, OWNER, sendEmail } from "./email";
import { inTime } from "./inTime";

const CLERK_TIMEOUT_MS = 10_000;
// The most Clerk looks up at once.
const PER_REQUEST = 100;
/** More than this at once is more likely a mistake than people who left. */
const MOST_AT_ONCE = 3;

/**
 * Accounts with data here whose sign-in no longer exists at Clerk. Restoring the database
 * brings back accounts deleted since then; deleting somebody at Clerk leaves their data.
 */
export async function findGoneAccounts(env: Env["Bindings"], db: DbService) {
  const { users } = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
  // Ours first: somebody who signs up meanwhile isn't in it.
  // Who has a deletion request is left to that: it may be half done, and it ends with an email.
  const asked = new Set((await db.listDeletionRequests()).map((r) => r.clerkUserId));
  const accounts = (await db.listAccounts()).filter((a) => a.clerkUserId !== env.DEV_USER_ID);
  const atClerk = new Set<string>();
  for (let i = 0; i < accounts.length; i += PER_REQUEST) {
    const userId = accounts.slice(i, i + PER_REQUEST).map((a) => a.clerkUserId);
    const { data } = await inTime(users.getUserList({ userId, limit: PER_REQUEST }), CLERK_TIMEOUT_MS);
    for (const user of data) atClerk.add(user.id);
  }
  // With the key of another Clerk app, everybody seems gone.
  if (accounts.length && !atClerk.size) throw new Error("Clerk knows none of the accounts. Is CLERK_SECRET_KEY right?");
  const admins = allowlist(env);
  return accounts
    .filter((a) => !atClerk.has(a.clerkUserId) && !asked.has(a.clerkUserId))
    .map((a) => ({ ...a, isAdmin: a.isAdmin || admins.has(a.clerkUserId) }));
}

/**
 * Deletes the data of an account whose sign-in is gone. Asks Clerk about this one again,
 * and only goes on if it says that there's no such user. Never an admin's. Check first
 * that deletions aren't paused (mayDelete).
 */
export async function deleteGoneAccount(env: Env["Bindings"], db: DbService, clerkUserId: string): Promise<boolean> {
  try {
    await inTime(createClerkClient({ secretKey: env.CLERK_SECRET_KEY }).users.getUser(clerkUserId), CLERK_TIMEOUT_MS);
    return false;
  } catch (err) {
    if (!isNotFound(err)) throw err;
  }
  return await db.deleteAccount(clerkUserId, "gone");
}

/**
 * Deletes the data of all accounts whose sign-in is gone. If there are many, an admin has
 * to, and is told so every day. Returns whether none are left.
 */
export async function deleteGoneAccounts(env: Env["Bindings"], db: DbService): Promise<boolean> {
  try {
    if (!(await mayDelete(env, db))) return false;
    const gone = (await findGoneAccounts(env, db)).filter((a) => !a.isAdmin);
    if (gone.length > MOST_AT_ONCE) {
      auditAs("schedule", "account.deleteGone", { refused: "too many", count: gone.length });
      const day = new Date().toISOString().slice(0, 10);
      // With this key, Resend sends it only once a day, unless the number changes.
      const key = `gone-${day}-${String(gone.length)}`;
      await sendEmail(env, OWNER, key, accountsWaiting(gone.length));
      return false;
    }
    let ok = true;
    for (const { clerkUserId } of gone) {
      try {
        const deleted = await deleteGoneAccount(env, db, clerkUserId);
        auditAs("schedule", "account.deleteGone", { clerkUserId, deleted });
      } catch (err) {
        console.error(`[deleteGoneAccounts] userId=${clerkUserId} failed:`, err);
        ok = false;
      }
    }
    return ok;
  } catch (err) {
    // The next run tries again.
    console.error("[deleteGoneAccounts] Failed:", err);
    return false;
  }
}
