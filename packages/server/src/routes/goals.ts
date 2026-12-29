import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { GameModeSchema, SetGoalInputSchema } from "@season-sprint/shared";
import type { GoalsAnswer, SetGoalAnswer } from "@season-sprint/shared";
import type { Env } from "../index";
import type { Answer } from "../utils/answer";
import getEmail from "../getEmail";
import { broadcast } from "../utils/broadcast";

const goals = new Hono<Env>();

// The user's goal rank per mode, e.g. { "world-tour": "Gold 2" }. Modes without
// a goal are left out.
goals.get("/", async (c) => {
  const { userId } = c.get("auth");
  return c.json({ goals: await c.get("db").getGoals(userId) }) satisfies Answer<GoalsAnswer>;
});

goals.put("/:mode", zValidator("json", SetGoalInputSchema), async (c) => {
  const mode = GameModeSchema.safeParse(c.req.param("mode"));
  if (!mode.success) return c.text("Unknown mode", 404);
  const { userId } = c.get("auth");
  const email = await getEmail(c);

  const goal = { mode: mode.data, badge: c.req.valid("json").badge };
  await c.get("db").setGoal(userId, email, goal.mode, goal.badge);
  broadcast(c, userId, "goal:update", goal);
  return c.json(goal) satisfies Answer<SetGoalAnswer>;
});

export default goals;
