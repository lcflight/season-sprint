import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { CountUseInputSchema } from "@season-sprint/shared";
import type { Env } from "../index";
import { isAdmin } from "../middleware/admin";
import { countUse } from "../utils/usageCounts";

const usage = new Hono<Env>();

// Only signed-in people can add to the totals, but who it was isn't saved or logged.
usage.post("/", zValidator("json", CountUseInputSchema), async (c) => {
  // Admins test a lot, so they're counted apart.
  await countUse(c.env.D1, c.req.valid("json").name, await isAdmin(c));
  return c.body(null, 204);
});

export default usage;
