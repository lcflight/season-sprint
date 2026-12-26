-- One score per user, mode and day. Production already has this rule: the first
-- version of 0005 created it there, before the file was changed to a plain index.
-- This gives every database the same one.
--
-- Scores are now deleted with their user, like everything else a user owns.
-- SQLite can't change a foreign key in place, so the table is rebuilt.
PRAGMA defer_foreign_keys=ON;
CREATE TABLE "new_Record" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "date" DATETIME NOT NULL,
    "winPoints" INTEGER NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'world-tour',
    "userId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Record_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Record" ("id", "date", "winPoints", "mode", "userId", "createdAt", "updatedAt")
SELECT "id", "date", "winPoints", "mode", "userId", "createdAt", "updatedAt" FROM "Record";
DROP TABLE "Record";
ALTER TABLE "new_Record" RENAME TO "Record";
CREATE UNIQUE INDEX "Record_userId_mode_date_key" ON "Record"("userId", "mode", "date");
PRAGMA defer_foreign_keys=OFF;

-- clerkUserId says who someone is. An email can come back under a new sign-in
-- (account deleted, then made again), which this rule blocked from ever saving.
DROP INDEX "User_email_key";
