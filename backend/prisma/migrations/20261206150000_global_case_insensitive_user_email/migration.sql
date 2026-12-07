BEGIN;

DO $$
DECLARE
  duplicate_report TEXT;
BEGIN
  SELECT string_agg(email_key || ' (' || duplicate_count || ')', ', ')
    INTO duplicate_report
  FROM (
    SELECT lower("email") AS email_key, count(*) AS duplicate_count
    FROM "User"
    GROUP BY lower("email")
    HAVING count(*) > 1
  ) AS duplicates;

  IF duplicate_report IS NOT NULL THEN
    RAISE EXCEPTION 'Global case-insensitive email duplicates must be resolved before migration: %', duplicate_report;
  END IF;
END $$;

DROP INDEX "User_email_organisationId_lower_key";
DROP INDEX "User_email_organisationId_key";

CREATE UNIQUE INDEX "User_email_key" ON "User"("email");
CREATE UNIQUE INDEX "User_email_lower_key" ON "User"(lower("email"));

COMMIT;
