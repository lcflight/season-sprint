/** Dates are midnight UTC of the day, null while the wiki doesn't have them. */
export interface Season {
  name: string;
  start: string | null;
  end: string | null;
  source: string;
}

/** GET /seasons answer, oldest season first. */
export interface SeasonsAnswer {
  fetchedAt: string;
  source: string;
  seasons: Season[];
  currentSeason: Pick<Season, "name" | "start" | "end"> | null;
}
