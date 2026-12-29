import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { CreateBadgeSampleInputSchema } from "@season-sprint/shared";
import type {
  CountBadgeSamplesAnswer,
  CreateBadgeSampleAnswer,
  DeleteBadgeSamplesAnswer,
} from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import getEmail from "../getEmail";

// Opt-in badge samples from the web screen tracker. The client sends them only
// after the user turns sharing on, and says so (consent: true).

const badgeSamples = new Hono<Env>();

// A tracker sends a handful per session; this only stops a runaway client.
export const BADGE_SAMPLES_PER_DAY = 300;

badgeSamples.post("/", zValidator("json", CreateBadgeSampleInputSchema), async (c) => {
  const { userId } = c.get("auth");
  const db = c.get("db");
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  if ((await db.countRecentBadgeSamples(userId, since)) >= BADGE_SAMPLES_PER_DAY) {
    return c.json({ error: "Daily badge sample limit reached" }, 429);
  }
  const email = await getEmail(c);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { consent, ...data } = c.req.valid("json");
  const sample = await db.createBadgeSample(userId, email, data);
  return c.json(sample) satisfies Answer<CreateBadgeSampleAnswer>;
});

badgeSamples.get("/count", async (c) => {
  const { userId } = c.get("auth");
  return c.json({ count: await c.get("db").countBadgeSamples(userId) }) satisfies Answer<CountBadgeSamplesAnswer>;
});

// "Delete what I've shared": every sample of the caller's.
badgeSamples.delete("/", async (c) => {
  const { userId } = c.get("auth");
  return c.json({ deleted: await c.get("db").deleteBadgeSamples(userId) }) satisfies Answer<DeleteBadgeSamplesAnswer>;
});

export default badgeSamples;
