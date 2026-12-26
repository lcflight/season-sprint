import { z } from "zod";

/** A goal rank by name, e.g. "Gold 2". Its points come from the client's rank
 *  tables, so a goal survives those tables changing. */
export const GoalBadgeSchema = z
  .string()
  .regex(/^(Bronze|Silver|Gold|Platinum|Diamond|Emerald) [1-4]$/);

/** PUT /me/goals/:mode body. */
export const SetGoalInputSchema = z.object({ badge: GoalBadgeSchema });
export type SetGoalInput = z.infer<typeof SetGoalInputSchema>;
