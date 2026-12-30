-- AlterTable: Add unique organisation code and profile fields safely
ALTER TABLE "Organisation" ADD COLUMN "code" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "description" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "contactEmail" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "contactPhone" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "address" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "website" TEXT;
ALTER TABLE "Organisation" ADD COLUMN "timezone" TEXT NOT NULL DEFAULT 'UTC';

-- Backfill unique business codes for all existing organisations while preserving UUIDs and names
WITH numbered AS (
  SELECT
    "id",
    COALESCE(NULLIF(LEFT(REGEXP_REPLACE(UPPER("name"), '[^A-Z0-9]', '', 'g'), 4), ''), 'ORG') AS prefix,
    UPPER(SUBSTRING(MD5("id"), 1, 4)) AS hash_part,
    ROW_NUMBER() OVER (
      PARTITION BY COALESCE(NULLIF(LEFT(REGEXP_REPLACE(UPPER("name"), '[^A-Z0-9]', '', 'g'), 4), ''), 'ORG'), UPPER(SUBSTRING(MD5("id"), 1, 4))
      ORDER BY "createdAt", "id"
    ) AS rn
  FROM "Organisation"
  WHERE "code" IS NULL
)
UPDATE "Organisation" o
SET "code" = CASE
  WHEN n.rn = 1 THEN 'ORG-' || n.prefix || '-' || n.hash_part
  ELSE 'ORG-' || n.prefix || '-' || n.hash_part || n.rn::TEXT
END
FROM numbered n
WHERE o."id" = n."id";

ALTER TABLE "Organisation" ALTER COLUMN "code" SET NOT NULL;
ALTER TABLE "Organisation" ALTER COLUMN "code" SET DEFAULT ('ORG-' || UPPER(SUBSTRING(REPLACE(gen_random_uuid()::text, '-', ''), 1, 8)));

-- CreateIndex
CREATE UNIQUE INDEX "Organisation_code_key" ON "Organisation"("code");
