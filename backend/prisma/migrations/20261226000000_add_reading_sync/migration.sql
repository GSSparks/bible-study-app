ALTER TABLE "User"
  ADD COLUMN "syncReadingPosition" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "readingReference" TEXT,
  ADD COLUMN "readingRevision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "readingUpdatedAt" TIMESTAMP(3);
