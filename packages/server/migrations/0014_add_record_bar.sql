-- AlterTable
-- Whether this score's bar is drawn in the points-per-day graph: 'shown' or
-- 'hidden' if the user chose, NULL to let the app decide.
ALTER TABLE "Record" ADD COLUMN "bar" TEXT;
