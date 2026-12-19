-- AddColumn
-- Which tracker the badge came from: World Tour or Ranked (their badges look
-- different and are learned separately).
ALTER TABLE "BadgeSample" ADD COLUMN "mode" TEXT NOT NULL DEFAULT 'world-tour';
