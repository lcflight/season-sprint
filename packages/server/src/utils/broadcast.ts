import type { Context } from "hono";
import type { LiveUpdates } from "@season-sprint/shared";
import type { Env } from "../index";
import { inBackground } from "./inBackground";

/** Something that is T once it arrives as JSON: its dates may still be Dates. */
type BeforeJson<T> = string extends T
  ? T | Date
  : T extends object
    ? { [K in keyof T]: BeforeJson<T[K]> }
    : T;

/**
 * Send an event to all of a user's connected clients via their Durable Object.
 * Uses waitUntil to avoid blocking the response. Silently no-ops if the DO
 * binding is unavailable (e.g., in tests).
 */
export function broadcast<Event extends keyof LiveUpdates>(
  c: Context<Env>,
  userId: string,
  event: Event,
  data: BeforeJson<LiveUpdates[Event]>
): void {
  const userStream = c.env.USER_STREAM as DurableObjectNamespace | undefined;
  if (!userStream) return;

  const promise = (async () => {
    const id = userStream.idFromName(userId);
    const stub = userStream.get(id);
    await stub.fetch(
      new Request("https://do/broadcast", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ event, data }),
      })
    );
  })();

  inBackground(c, promise);
}
