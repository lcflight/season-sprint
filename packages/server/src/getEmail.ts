import { clerkClient } from "@clerk/clerk-sdk-node";
import type { Context } from "hono";
import type { Env } from "./index";
import { inBackground } from "./utils/inBackground";

const CLERK_TIMEOUT_MS = 3000;
// How long a saved address is used without asking Clerk whether it changed.
const FRESH_MS = 24 * 60 * 60 * 1000;

const PLACEHOLDER = "@unknown.local";
/** Whether this is what we save when Clerk couldn't be asked for the real address. */
export const isPlaceholder = (email: string) => email.endsWith(PLACEHOLDER);

/** The account's primary address at Clerk, or null if it doesn't answer in time. */
async function askClerk(userId: string): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  // @clerk/clerk-sdk-node is a Node SDK and is fragile inside Cloudflare
  // Workers (V8 isolates, no Node runtime): it can throw at runtime.
  try {
    const user = await Promise.race([
      clerkClient.users.getUser(userId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => { reject(new Error("no answer in time")); }, CLERK_TIMEOUT_MS);
      }),
    ]);
    const primary = user.emailAddresses.find((e) => e.id === user.primaryEmailAddressId);
    return (primary ?? user.emailAddresses.at(0))?.emailAddress ?? null;
  } catch (err) {
    console.warn(`[getEmail] Clerk lookup failed for userId=${userId}:`, err);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** An address that needs no lookup: from the API key's account, or the dev user's. */
function knownEmail(c: Context<Env>): string | undefined {
  const { userId, email } = c.get("auth");
  if (email) return email;
  return c.env.DEV_USER_ID && userId === c.env.DEV_USER_ID ? `${userId}@dev.local` : undefined;
}

/**
 * The caller's address, to save with their account. A save doesn't wait for Clerk if
 * the address is known: about once a day it's checked after the response is sent.
 */
export default async function getEmail(c: Context<Env>): Promise<string> {
  const known = knownEmail(c);
  if (known) return known;
  const { userId } = c.get("auth");
  const db = c.get("db");
  const saved = await db.getUserEmail(userId);
  if (saved && !isPlaceholder(saved.email)) {
    if (Date.now() - saved.updatedAt.getTime() > FRESH_MS) inBackground(c, refresh(userId, db));
    return saved.email;
  }
  return (await askClerk(userId)) ?? userId + PLACEHOLDER;
}

async function refresh(userId: string, db: Env["Variables"]["db"]) {
  try {
    const email = await askClerk(userId);
    if (email) await db.setUserEmail(userId, email);
  } catch (err) {
    console.warn(`[getEmail] Couldn't refresh the address of userId=${userId}:`, err);
  }
}

/** The caller's address as it is now, for when someone has to write to them. */
export async function getCurrentEmail(c: Context<Env>): Promise<string> {
  const known = knownEmail(c);
  if (known) return known;
  const { userId } = c.get("auth");
  const current = await askClerk(userId);
  return current ?? (await c.get("db").getUserEmail(userId))?.email ?? userId + PLACEHOLDER;
}
