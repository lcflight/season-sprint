import type { DeleteAccountAnswer } from "@season-sprint/shared";
import type { Env } from "../index";
import type { DbService } from "../services/db";
import { allowlist } from "../middleware/admin";
import { auditAs } from "./audit";
import { countRun, isStillWanted, mayDelete } from "./deletionGuard";
import { askLedger } from "./deletionLedger";
import { deleteSignIn } from "./deleteSignIn";
import { accountDeleted, sendEmail } from "./email";

/**
 * Deletes an account: first the sign-in at Clerk, then everything it holds and its
 * deletion requests, and then tells them by email. Safe to repeat. Check first that it
 * isn't an admin's, and that deletions aren't paused (mayDelete).
 */
export async function removeAccount(
  env: Env["Bindings"],
  db: DbService,
  request: { id: string; email: string },
  clerkUserId: string
): Promise<DeleteAccountAnswer> {
  // The sign-in goes first: if that fails, nothing has changed yet for the person.
  const signIn = await deleteSignIn(clerkUserId, env.CLERK_SECRET_KEY);
  if (signIn === "failed") return { signIn, data: "kept", emailed: false };
  let data: DeleteAccountAnswer["data"];
  try {
    data = (await db.deleteAccount(clerkUserId, request.id)) ? "deleted" : "missing";
  } catch (err) {
    console.error(`[removeAccount] Couldn't delete the data of userId=${clerkUserId}:`, err);
    return { signIn, data: "failed", emailed: false };
  }
  try {
    await askLedger(env, { do: "forget", userId: clerkUserId });
  } catch (err) {
    // mayDelete tidies this up.
    console.error(`[removeAccount] The ledger still has userId=${clerkUserId}:`, err);
  }
  // The address is gone from the database now; this is the last use of it.
  return { signIn, data, emailed: await sendEmail(env, request.email, `deleted-${request.id}`, accountDeleted()) };
}

// Each takes several database queries, and a run may only make so many.
const PER_RUN = 5;

/**
 * Deletes the accounts whose waiting period is over. What fails stays due, so the next
 * run tries it again. Returns whether all it tried are gone: not while deletions are
 * paused, or when one failed or was refused.
 */
export async function deleteDueAccounts(env: Env["Bindings"], db: DbService): Promise<boolean> {
  try {
    if (!(await mayDelete(env, db))) return false;
    await countRun(env, db);
  } catch (err) {
    console.error("[deleteDueAccounts] Couldn't check whether the database was restored, so nothing is deleted:", err);
    return false;
  }
  let ok = true;
  for (const id of await db.dueDeletions(PER_RUN)) {
    try {
      // Again, as an admin may have stopped it since.
      const request = await db.getDeletionRequest(id);
      if (!request?.clerkUserId || !request.deleteAfter) continue;
      const { clerkUserId } = request;
      const details = { requestId: id, clerkUserId };
      if (allowlist(env).has(clerkUserId) || (await db.isUserAdmin(clerkUserId))) {
        auditAs("schedule", "account.delete", { ...details, refused: "admin" });
        ok = false;
        continue;
      }
      if (!(await isStillWanted(env, clerkUserId, id))) {
        auditAs("schedule", "account.delete", { ...details, refused: "not in the ledger" });
        ok = false;
        continue;
      }
      const result = await removeAccount(env, db, request, clerkUserId);
      auditAs("schedule", "account.delete", { ...details, ...result });
      if (result.data === "kept" || result.data === "failed") ok = false;
    } catch (err) {
      console.error(`[deleteDueAccounts] Request ${id} failed:`, err);
      ok = false;
    }
  }
  return ok;
}
