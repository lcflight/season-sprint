import type { Context } from "hono";
import type { Env } from "../index";

/** Lets work finish after the response is sent. It has to handle its own errors. */
export function inBackground(c: Context<Env>, work: Promise<unknown>): void {
  try {
    c.executionCtx.waitUntil(work);
  } catch {
    // executionCtx not available (e.g., in tests) — fire and forget
    void work;
  }
}
