import { createClerkClient } from "@clerk/backend";
import type { DeleteAccountAnswer } from "@season-sprint/shared";
import { inTime } from "./inTime";

const CLERK_TIMEOUT_MS = 10_000;

/** Whether Clerk answered that there is no such user. */
export const isNotFound = (err: unknown) =>
  typeof err === "object" && err !== null && "status" in err && err.status === 404;

/** Whether somebody still has a user at Clerk, or null if it doesn't say. */
export async function hasSignIn(clerkUserId: string, secretKey: string): Promise<boolean | null> {
  try {
    await inTime(createClerkClient({ secretKey }).users.getUser(clerkUserId), CLERK_TIMEOUT_MS);
    return true;
  } catch (err) {
    if (isNotFound(err)) return false;
    console.error(`[hasSignIn] Clerk didn't say whether userId=${clerkUserId} exists:`, err);
    return null;
  }
}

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
