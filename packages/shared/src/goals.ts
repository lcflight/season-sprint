import { z } from "zod";
import type { GameMode } from "./gameMode";

/** A goal rank by name, e.g. "Gold 2". Its points come from the client's rank
 *  tables, so a goal survives those tables changing. */
export const GoalBadgeSchema = z
  .string()
  .regex(/^(Bronze|Silver|Gold|Platinum|Diamond|Emerald) [1-4]$/);

/** PUT /me/goals/:mode body. */
export const SetGoalInputSchema = z.object({ badge: GoalBadgeSchema });
export type SetGoalInput = z.infer<typeof SetGoalInputSchema>;

/** GET /me/goals answer. Modes without a goal are left out. */
export interface GoalsAnswer {
  goals: Partial<Record<GameMode, string>>;
}

/** PUT /me/goals/:mode answer. */
export interface SetGoalAnswer {
  mode: GameMode;
  badge: string;
}
