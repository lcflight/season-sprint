import type { Env } from "../index";
import { isPlaceholder } from "../getEmail";
import { inTime } from "./inTime";

// Resend has this domain, with its DNS records at name.com. It can't receive email, so
// replies go to another address.
const FROM = "Season Sprint <account@mail.seasonsprint.com>";
const REPLY_TO = "larthur.creations@gmail.com";
const PAGE = "https://app.seasonsprint.com/delete-account";
const TIMEOUT_MS = 8000;
const TRIES = 2;

interface Email {
  subject: string;
  /** Paragraphs, of our own words only: they aren't escaped for HTML. */
  body: string[];
}

/** The server doesn't know the reader's time zone. */
const inUtc = (date: Date) =>
  date.toLocaleString("en-US", { dateStyle: "long", timeStyle: "short", timeZone: "UTC" }) + " (UTC)";

export const deletionScheduled = (deleteAfter: Date): Email => ({
  subject: "Your Season Sprint account will be deleted",
  body: [
    `You asked us to delete your Season Sprint account. That will happen after ${inUtc(deleteAfter)}.`,
    `Changed your mind? Until then, sign in and choose "Keep my account": ${PAGE}`,
    "If you didn't ask for this, somebody else can get into your account. Keep your account as above, and then change your password under Manage account. If you need help, reply to this email.",
  ],
});

export const accountDeleted = (): Email => ({
  subject: "Your Season Sprint account is deleted",
  body: [
    "Your Season Sprint account is deleted, with your sign-in, scores, goals, API keys and any badge pictures you shared. This can't be undone.",
    "This is the last email you'll get about it. Thanks for using Season Sprint.",
  ],
});

/**
 * Sends an email through Resend. Never throws: what it's about has happened either way.
 * `key` says which email this is, so trying again never sends it twice. Returns whether
 * Resend took it, which is false while there is no RESEND_API_KEY.
 */
export async function sendEmail(env: Env["Bindings"], to: string, key: string, email: Email): Promise<boolean> {
  if (!env.RESEND_API_KEY || isPlaceholder(to)) return false;
  const request = {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": key,
      "User-Agent": "season-sprint-server", // Resend refuses requests without one
    },
    body: JSON.stringify({
      from: FROM,
      to,
      reply_to: REPLY_TO,
      subject: email.subject,
      text: email.body.join("\n\n"),
      html: email.body.map((p) => `<p>${p.replace(PAGE, `<a href="${PAGE}">${PAGE}</a>`)}</p>`).join("\n"),
    }),
  };
  for (let i = 1; i <= TRIES; i++) {
    let problem: string;
    try {
      const res = await inTime(fetch("https://api.resend.com/emails", request), TIMEOUT_MS);
      if (res.ok) return true;
      problem = `status ${String(res.status)}`;
      // Asking again won't help, except when it's busy.
      if (res.status < 500 && res.status !== 429) i = TRIES;
    } catch (err) {
      problem = err instanceof Error ? err.message : "no answer";
    }
    // Without Resend's own words: they can hold the address.
    console.error(`[sendEmail] ${key} wasn't sent: ${problem}`);
  }
  return false;
}
