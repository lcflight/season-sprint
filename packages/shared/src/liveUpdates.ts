import type { BulkUpsertAnswer, SavedRecord } from "./records";
import type { SetGoalAnswer } from "./goals";
import type { GameMode } from "./gameMode";

/** POST /me/stream/token answer: lets the browser open /me/stream. `expiresIn`: seconds. */
export interface StreamTokenAnswer {
  token: string;
  expiresIn: number;
}

/** What /me/stream sends after a change on any device, by event. */
export interface LiveUpdates {
  "record:upsert": SavedRecord;
  "record:delete": { id: string; mode: string };
  "record:delete-all": { mode: string };
  "record:bulk-upsert": BulkUpsertAnswer & { mode: GameMode };
  "goal:update": SetGoalAnswer;
}

/** A message on /me/stream, as JSON. */
export type LiveUpdate = {
  [Event in keyof LiveUpdates]: { event: Event; data: LiveUpdates[Event] };
}[keyof LiveUpdates];
