-- World Tour fans totals now match the wiki's "Total Fans": Bronze 4 takes 2,000,
-- which the app left out. Move saved Season 12 (from 2026-10-20) totals up by 2,000.
--
-- Rows last saved before PR #166 (merged 2026-10-26T05:11:39Z) are skipped: the first
-- fans table already ran exactly 2,000 higher, i.e. on this scale.
--
-- Not re-runnable, and rows saved by the new web app must not be shifted: apply once,
-- together with the web deploy. Capped at 444,000 (Emerald 1), the most there is. updatedAt is left alone.
UPDATE "Record"
SET "winPoints" = MIN("winPoints" + 2000, 444000)
WHERE "mode" = 'world-tour'
  AND "date" >= '2026-10-20'
  AND "updatedAt" >= '2026-10-26T05:11:39';
