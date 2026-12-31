-- CreateTable
CREATE TABLE "DeletedAccount" (
    "clerkUserId" TEXT NOT NULL PRIMARY KEY,
    "requestId" TEXT NOT NULL,
    "deletedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
