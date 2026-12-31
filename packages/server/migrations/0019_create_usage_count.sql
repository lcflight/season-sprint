-- CreateTable
CREATE TABLE "UsageCount" (
    "day" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "n" INTEGER NOT NULL,

    PRIMARY KEY ("day", "name")
);
