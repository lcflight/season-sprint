import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { DELETION_WAIT_DAYS, ScheduleDeletionInputSchema } from "@season-sprint/shared";
import type { AccountDeletionAnswer } from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import { getCurrentEmail } from "../getEmail";
import { isAdmin } from "../middleware/admin";
import { recentlyVerified } from "../middleware/auth";
import { audit } from "../utils/audit";
import { askLedger } from "../utils/deletionLedger";
import { deletionScheduled, sendEmail } from "../utils/email";
import { inBackground } from "../utils/inBackground";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

// People delete their own account: it happens by itself after a waiting period
// (deleteDueAccounts), during which they can cancel. Whose account it is comes from
// the session, never from what they send.
const accountDeletion = new Hono<Env>();

accountDeletion.get("/", async (c) => {
  const { userId } = c.get("auth");
  const deleteAfter = await c.get("db").getScheduledDeletion(userId);
  if (!deleteAfter) return c.json({ deleteAfter }) satisfies Answer<AccountDeletionAnswer>;
  const { ledger } = await askLedger(c.env, { do: "read" });
  // Not in the ledger: they cancelled, and restoring the database brought it back.
  const isWanted = ledger.runs === null || userId in ledger.wanted;
  return c.json({ deleteAfter: isWanted ? deleteAfter : null, paused: !!ledger.pausedAt }) satisfies Answer<AccountDeletionAnswer>;
});

accountDeletion.post("/", zValidator("json", ScheduleDeletionInputSchema), async (c) => {
  const { userId } = c.get("auth");
  if (await isAdmin(c)) return c.text("Admin accounts can't be deleted", 409);
  if (!recentlyVerified(c)) return c.text("Confirm that it's you first", 403);
  const { reason } = c.req.valid("json");
  const email = await getCurrentEmail(c);
  const wanted = new Date(Date.now() + DELETION_WAIT_DAYS * DAY_MS);
  const db = c.get("db");
  // One that isn't in the ledger was cancelled before, so its date mustn't count.
  const { ledger } = await askLedger(c.env, { do: "read" });
  if (ledger.runs !== null && !(userId in ledger.wanted)) {
    await db.cancelScheduledDeletion(userId, new Date(Date.now() - MINUTE_MS));
  }
  const { id, deleteAfter, isNew } = await db.scheduleDeletion(userId, email, wanted, reason);
  // If this fails they get an error, and nothing is deleted: that takes both records.
  await askLedger(c.env, { do: "want", userId, requestId: id, deleteAfter: deleteAfter.toISOString() });
  if (isNew) {
    audit(c, "account.delete.schedule", { requestId: id, deleteAfter });
    inBackground(c, sendEmail(c.env, email, `scheduled-${id}`, deletionScheduled(deleteAfter)));
  }
  return c.json({ deleteAfter }) satisfies Answer<AccountDeletionAnswer>;
});

accountDeletion.delete("/", async (c) => {
  const { userId } = c.get("auth");
  const db = c.get("db");
  // The ledger first: once it's gone there, the account can't be deleted any more.
  const { done } = await askLedger(c.env, { do: "cancel", userId });
  // Its date has passed, and it may be half deleted already.
  if (!done) return c.text("It's too late to cancel", 409);
  if (await db.cancelScheduledDeletion(userId)) audit(c, "account.delete.cancel");
  return c.json({ deleteAfter: null }) satisfies Answer<AccountDeletionAnswer>;
});

export default accountDeletion;
