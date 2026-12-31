/**
 * GET /admin/stats answer: how many people use Season Sprint. Totals only, and without
 * admins. Null: hidden, as a part of it is so small that it could point to somebody.
 */
export interface UsageStats {
  accounts: number;
  /** Have a score now. */
  withScore: number;
  /** Saved or changed a score in the last 7 and 30 days. */
  active7: number;
  active30: number;
  /** Deletions that people asked for and that aren't done yet. */
  deletionsWaiting: number;
  /** Which modes the active people of the last 30 days saved scores in. */
  modes: { worldTour: number; ranked: number; both: number } | null;
  withGoal: number | null;
  withApiKey: number | null;
  withBadgePictures: number | null;
  /** Oldest first; the last one is the current week. */
  weeks: UsageWeek[];
}

export interface UsageWeek {
  /** Its Monday, at midnight UTC. */
  start: string;
  newAccounts: number;
  /** Saved a score. For past weeks a bit low: only the first save and the last change of a score are known. */
  active: number;
}
