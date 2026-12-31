import { z } from "zod";

/** What the website counts. Each use adds one to that day's total, without who it was. */
export const COUNTED = [
  // The website was opened, once a day per browser.
  "opened-installed",
  "opened-browser",
  // Scores were saved: by the screen tracker, by hand, or as one import.
  "saved-tracker",
  "saved-hand",
  "saved-import",
  // Runs of the screen tracker, those that saved a score, and how they ended.
  "tracker-started",
  "tracker-saved",
  "tracker-stopped",
  "tracker-share-ended",
  "tracker-closed",
  "tracker-dropped",
] as const;

export const CountedSchema = z.enum(COUNTED);
export type Counted = z.infer<typeof CountedSchema>;

/** POST /me/usage body. */
export const CountUseInputSchema = z.object({ name: CountedSchema }).strict();
export type CountUseInput = z.infer<typeof CountUseInputSchema>;

/** Totals of 30 days each: the last ones, and the ones before. */
export interface UsageCounts {
  last30: Record<Counted, number>;
  before: Record<Counted, number>;
  /** The first day that was counted, YYYY-MM-DD. Null: nothing yet. */
  since: string | null;
}
