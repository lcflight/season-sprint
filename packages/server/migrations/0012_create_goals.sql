-- CreateTable
-- The goal rank a user picked, one per game mode. Stored by badge name, so it
-- doesn't depend on any season's point totals. Deleted with the user.
CREATE TABLE "Goal" (
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL,
    "badge" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    PRIMARY KEY ("userId", "mode"),
    CONSTRAINT "Goal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
