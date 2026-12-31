import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { DELETION_WAIT_DAYS, ScheduleDeletionInputSchema } from "@season-sprint/shared";
import type { AccountDeletionAnswer } from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import { getCurrentEmail, isPlaceholder } from "../getEmail";
import { isAdmin } from "../middleware/admin";
import { audit } from "../utils/audit";

const DAY_MS = 24 * 60 * 60 * 1000;

// People delete their own account: it happens by itself after a waiting period
// (deleteDueAccounts), during which they can cancel. Whose account it is comes from
// the session, never from what they send.
const accountDeletion = new Hono<Env>();

accountDeletion.get("/", async (c) => {
  const deleteAfter = await c.get("db").getScheduledDeletion(c.get("auth").userId);
  return c.json({ deleteAfter }) satisfies Answer<AccountDeletionAnswer>;
});

accountDeletion.post("/", zValidator("json", ScheduleDeletionInputSchema), async (c) => {
  const { userId } = c.get("auth");
  if (await isAdmin(c)) return c.text("Admin accounts can't be deleted", 409);
  const { email: typed, reason } = c.req.valid("json");
  const email = await getCurrentEmail(c);
  if (isPlaceholder(email)) return c.text("Couldn't look up the account's address", 503);
  if (typed.toLowerCase() !== email.trim().toLowerCase()) return c.text("That isn't the account's address", 400);

  const wanted = new Date(Date.now() + DELETION_WAIT_DAYS * DAY_MS);
  const { id, deleteAfter } = await c.get("db").scheduleDeletion(userId, email, wanted, reason);
  audit(c, "account.delete.schedule", { requestId: id, deleteAfter });
  return c.json({ deleteAfter }) satisfies Answer<AccountDeletionAnswer>;
});

accountDeletion.delete("/", async (c) => {
  const { userId } = c.get("auth");
  const db = c.get("db");
  const cancelled = await db.cancelScheduledDeletion(userId);
  if (cancelled) audit(c, "account.delete.cancel");
  // Still there: its date has passed, and it may be half deleted already.
  else if (await db.getScheduledDeletion(userId)) return c.text("It's too late to cancel", 409);
  return c.json({ deleteAfter: null }) satisfies Answer<AccountDeletionAnswer>;
});

export default accountDeletion;
