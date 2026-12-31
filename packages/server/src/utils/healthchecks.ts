import type { Env } from "../index";
import { inTime } from "./inTime";

const TIMEOUT_MS = 8000;

/** The slugs of the checks at Healthchecks.io. What each one waits for is in README.md. */
export type Check = "account-deletions" | "forget-deleted-ids" | "season-dates";

/**
 * Tells Healthchecks.io that a part of the scheduled job worked. It emails the owner when
 * it hasn't heard that for too long, so failures are told by saying nothing: one is
 * normal, and a job that doesn't run at all can't report anything. Sends only the name of
 * the check, nothing about people. Never throws. Does nothing without a
 * HEALTHCHECKS_PING_KEY.
 */
export async function checkIn(env: Env["Bindings"], check: Check): Promise<void> {
  if (!env.HEALTHCHECKS_PING_KEY) return;
  let problem = "no answer";
  try {
    const res = await inTime(
      fetch(`https://hc-ping.com/${env.HEALTHCHECKS_PING_KEY}/${check}`, { headers: { "User-Agent": "season-sprint-server" } }),
      TIMEOUT_MS
    );
    if (res.ok) return;
    problem = `status ${String(res.status)}`; // 404: there's no check with this slug
  } catch {
    // Without the error's own words: they can hold the address, and so the key.
  }
  console.error(`[checkIn] ${check} wasn't sent: ${problem}`);
}
