// Aggregates for the Badge Lab metrics app: how well the web tracker's World
// Tour badge reading works, from opt-in badge samples (no images here).
//
// "Truth" for a sample is the best label available: a developer's review,
// else the label the readout itself gives below 24,000 (kind "known"), else
// the user's answer to the prompt. Each metric says which truths it uses.

import { MATCH_MARGIN, MATCH_MIN, type BadgeDoubt } from "@season-sprint/shared";

export interface BadgeSampleRow {
  id: string;
  userId: string;
  mode: string;
  kind: string;
  required: number;
  inRank: number;
  tierRead: number | null;
  tierScore: number | null;
  predictedMetal: string | null;
  predictedScore: number | null;
  secondMetal: string | null;
  secondScore: number | null;
  templateSource: string;
  knownLabel: string | null;
  userLabel: string | null;
  decidedLabel: string | null;
  learnEvent: string;
  confirmations: number;
  captureWidth: number;
  captureHeight: number;
  sessionId: string;
  clientVersion: string;
  reviewLabel: string | null;
  reviewInvalid: boolean;
  reviewedAt: Date | null;
  createdAt: Date;
}

export const METALS = ["Bronze", "Silver", "Gold", "Platinum", "Diamond", "Emerald"];

const metalOf = (label: string | null) => (label ? label.split(" ")[0] : null);
const tierOf = (label: string | null) => (label ? Number(label.split(" ")[1]) : null);
const day = (d: Date) => d.toISOString().slice(0, 10);

/** Best available label, and where it came from. */
export function truthOf(r: BadgeSampleRow): { label: string | null; source: string } {
  if (r.reviewInvalid) return { label: null, source: "invalid" };
  if (r.reviewLabel) return { label: r.reviewLabel, source: "review" };
  if (r.knownLabel) return { label: r.knownLabel, source: "known" };
  if (r.userLabel) return { label: r.userLabel, source: "user" };
  return { label: null, source: "none" };
}

function rate(hit: number, total: number) {
  return { hit, total, rate: total ? hit / total : null };
}

const SCORE_MIN = 0.5;
const SCORE_STEP = 0.02;
const SCORE_BINS = Math.round((1 - SCORE_MIN) / SCORE_STEP);

// Bars are sorted into by whole thousandths: (0.58 - 0.5) / 0.02 is 3.9999…
const thousandths = (n: number) => Math.round(n * 1000);

/** Only what the lab shows of it, so without whose it is. */
const doubt = (r: BadgeSampleRow, truth: string, scoreBin: number | null, marginBin: number | null): BadgeDoubt => ({
  id: r.id,
  mode: r.mode,
  kind: r.kind,
  required: r.required,
  inRank: r.inRank,
  tierRead: r.tierRead,
  predictedMetal: r.predictedMetal,
  predictedScore: r.predictedScore,
  secondMetal: r.secondMetal,
  secondScore: r.secondScore,
  knownLabel: r.knownLabel,
  userLabel: r.userLabel,
  decidedLabel: r.decidedLabel,
  captureWidth: r.captureWidth,
  captureHeight: r.captureHeight,
  createdAt: r.createdAt.toISOString(),
  truth,
  scoreBin,
  marginBin,
});

export function badgeMetrics(rows: BadgeSampleRow[]) {
  const users = new Set<string>();
  const sessions = new Set<string>();
  const byKind: Record<string, number> = {};
  const daily = new Map<string, { day: string; known: number; auto: number; prompt: number; skipped: number }>();
  const learn: Record<string, number> = {};
  const truthSources: Record<string, number> = {};

  // Metal matcher: predicted vs truth, wherever both exist.
  let matchHit = 0;
  let matchTotal = 0;
  const confusion: Record<string, Record<string, number>> = {};
  // Score histograms of the top match, split by whether it was right.
  const scoreRight = new Array(SCORE_BINS).fill(0);
  const scoreWrong = new Array(SCORE_BINS).fill(0);
  // Margin (best - second) histogram, same split.
  const marginRight = new Array(25).fill(0);
  const marginWrong = new Array(25).fill(0);
  const doubts: BadgeDoubt[] = [];

  // Tier digit reader.
  let tierHit = 0;
  let tierTotal = 0;
  let tierMissing = 0;
  let tierChecked = 0;

  // Users' prompt answers vs a developer's review.
  let userHit = 0;
  let userTotal = 0;
  // Auto decisions vs any truth that isn't the decision itself.
  let autoHit = 0;
  let autoTotal = 0;
  let reviewed = 0;
  let unreviewedPrompts = 0;

  const resolutions = new Map<string, number>();
  const versions = new Map<string, number>();

  for (const r of rows) {
    users.add(r.userId);
    sessions.add(r.sessionId);
    byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
    learn[r.learnEvent] = (learn[r.learnEvent] ?? 0) + 1;
    if (r.reviewedAt) reviewed++;
    const res = `${String(r.captureWidth)}x${String(r.captureHeight)}`;
    resolutions.set(res, (resolutions.get(res) ?? 0) + 1);
    versions.set(r.clientVersion || "?", (versions.get(r.clientVersion || "?") ?? 0) + 1);

    const d = day(new Date(r.createdAt));
    let row = daily.get(d);
    if (!row) daily.set(d, (row = { day: d, known: 0, auto: 0, prompt: 0, skipped: 0 }));
    if (r.kind === "prompt" && !r.userLabel) row.skipped++;
    else if (r.kind === "known" || r.kind === "auto" || r.kind === "prompt") row[r.kind]++;

    const truth = truthOf(r);
    truthSources[truth.source] = (truthSources[truth.source] ?? 0) + 1;
    const tMetal = metalOf(truth.label);

    if (r.kind === "prompt" && r.userLabel && !r.reviewedAt) unreviewedPrompts++;

    if (tMetal && r.predictedMetal) {
      matchTotal++;
      const right = r.predictedMetal === tMetal;
      if (right) matchHit++;
      (confusion[tMetal] ??= {})[r.predictedMetal] = (confusion[tMetal][r.predictedMetal] ?? 0) + 1;
      let scoreBin: number | null = null;
      let marginBin: number | null = null;
      let sure = false;
      if (r.predictedScore !== null) {
        sure = r.predictedScore >= MATCH_MIN && r.predictedScore - (r.secondScore ?? 0) >= MATCH_MARGIN;
        const bin = Math.min(SCORE_BINS - 1, Math.max(0, Math.floor(thousandths(r.predictedScore - SCORE_MIN) / thousandths(SCORE_STEP))));
        (right ? scoreRight : scoreWrong)[bin]++;
        scoreBin = bin;
        if (r.secondScore !== null) {
          const m = Math.min(24, Math.max(0, Math.floor(thousandths(r.predictedScore - r.secondScore) / 10)));
          (right ? marginRight : marginWrong)[m]++;
          marginBin = m;
        }
      }
      if (truth.label && (!right || !sure)) doubts.push(doubt(r, truth.label, scoreBin, marginBin));
    }

    const tTier = tierOf(truth.label);
    if (tTier) {
      tierChecked++;
      if (r.tierRead === null) tierMissing++;
      else {
        tierTotal++;
        if (r.tierRead === tTier) tierHit++;
      }
    }

    if (r.kind === "prompt" && r.userLabel && r.reviewLabel) {
      userTotal++;
      if (r.userLabel === r.reviewLabel) userHit++;
    }
    if (r.kind === "auto" && r.decidedLabel) {
      const other = r.reviewLabel ?? r.knownLabel;
      if (other) {
        autoTotal++;
        if (other === r.decidedLabel) autoHit++;
      }
    }
  }

  const kindCount = (k: string) => (byKind[k] as number | undefined) ?? 0;
  const capReads = kindCount("auto") + kindCount("prompt");
  const top = (m: Map<string, number>) =>
    [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10).map(([key, count]) => ({ key, count }));

  return {
    totals: {
      samples: rows.length,
      users: users.size,
      sessions: sessions.size,
      reviewed,
      unreviewedPrompts,
      byKind,
      truthSources,
    },
    // Share of "/ 24,000" reads the tracker named without asking.
    autoRate: rate(kindCount("auto"), capReads),
    matcher: {
      accuracy: rate(matchHit, matchTotal),
      confusion,
      scoreBins: Array.from({ length: SCORE_BINS }, (_, i) => +(SCORE_MIN + i * SCORE_STEP).toFixed(2)),
      scoreRight,
      scoreWrong,
      marginBins: Array.from({ length: 25 }, (_, i) => +(i * 0.01).toFixed(2)),
      marginRight,
      marginWrong,
      doubts,
    },
    tier: {
      accuracy: rate(tierHit, tierTotal),
      missing: rate(tierMissing, tierChecked),
    },
    // Users' answers that a developer's review agreed with.
    userAnswers: rate(userHit, userTotal),
    // Auto-named badges confirmed by a review or the readout.
    autoDecisions: rate(autoHit, autoTotal),
    learning: learn,
    daily: [...daily.values()].sort((a, b) => a.day.localeCompare(b.day)),
    resolutions: top(resolutions),
    clientVersions: top(versions),
    metals: METALS,
  };
}
