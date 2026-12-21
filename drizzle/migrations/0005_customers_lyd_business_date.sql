ALTER TABLE "customers"
    ADD COLUMN IF NOT EXISTS "address" text;

ALTER TABLE "daily_closings"
    ADD COLUMN IF NOT EXISTS "business_date" varchar(10);

UPDATE "daily_closings"
SET "business_date" = to_char("opened_at", 'YYYY-MM-DD')
WHERE "business_date" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_daily_closings_business_date"
    ON "daily_closings" ("business_date");

UPDATE "treasury_accounts"
SET "currency" = 'LYD'
WHERE "currency" = 'EGP';
