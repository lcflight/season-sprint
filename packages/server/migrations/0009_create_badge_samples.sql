-- CreateTable
-- Opt-in World Tour badge samples from the web screen tracker (see
-- packages/shared/src/badgeSamples.ts). Deleted with the user.
CREATE TABLE "BadgeSample" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "image" TEXT NOT NULL,
    "imageType" TEXT NOT NULL,
    "required" INTEGER NOT NULL,
    "inRank" INTEGER NOT NULL,
    "tierRead" INTEGER,
    "tierScore" REAL,
    "predictedMetal" TEXT,
    "predictedScore" REAL,
    "secondMetal" TEXT,
    "secondScore" REAL,
    "templateSource" TEXT NOT NULL,
    "knownLabel" TEXT,
    "userLabel" TEXT,
    "decidedLabel" TEXT,
    "learnEvent" TEXT NOT NULL,
    "confirmations" INTEGER NOT NULL DEFAULT 0,
    "captureWidth" INTEGER NOT NULL,
    "captureHeight" INTEGER NOT NULL,
    "sessionId" TEXT NOT NULL,
    "clientVersion" TEXT NOT NULL DEFAULT '',
    "reviewLabel" TEXT,
    "reviewInvalid" BOOLEAN NOT NULL DEFAULT false,
    "reviewedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "BadgeSample_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "BadgeSample_createdAt_idx" ON "BadgeSample"("createdAt");

-- CreateIndex
CREATE INDEX "BadgeSample_userId_createdAt_idx" ON "BadgeSample"("userId", "createdAt");
