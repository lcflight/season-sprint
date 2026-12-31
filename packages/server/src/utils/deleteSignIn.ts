import { createClerkClient } from "@clerk/backend";
import type { DeleteAccountAnswer } from "@season-sprint/shared";
import { inTime } from "./inTime";

const CLERK_TIMEOUT_MS = 10_000;

/** Whether Clerk answered that there is no such user. */
export const isNotFound = (err: unknown) =>
  typeof err === "object" && err !== null && "status" in err && err.status === 404;

/** Deletes somebody's user at Clerk, so they can't sign in any more. Safe to repeat. */
export async function deleteSignIn(clerkUserId: string, secretKey: string): Promise<DeleteAccountAnswer["signIn"]> {
  try {
    await inTime(createClerkClient({ secretKey }).users.deleteUser(clerkUserId), CLERK_TIMEOUT_MS);
    return "deleted";
  } catch (err) {
    if (isNotFound(err)) return "missing";
    console.error(`[deleteSignIn] Clerk didn't delete userId=${clerkUserId}:`, err);
    return "failed";
  }
}
