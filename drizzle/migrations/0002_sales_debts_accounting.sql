DO $$ BEGIN
    CREATE TYPE "public"."account_type" AS ENUM('asset', 'liability', 'equity', 'revenue', 'expense');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;

ALTER TABLE "daily_closings"
    ADD COLUMN IF NOT EXISTS "total_cash_receipts" numeric(14, 2) DEFAULT '0.00' NOT NULL,
    ADD COLUMN IF NOT EXISTS "total_bank_receipts" numeric(14, 2) DEFAULT '0.00' NOT NULL;

CREATE TABLE IF NOT EXISTS "customer_receipts" (
    "id" serial PRIMARY KEY NOT NULL,
    "receipt_number" varchar(50) NOT NULL UNIQUE,
    "customer_id" integer NOT NULL REFERENCES "customers"("id") ON DELETE RESTRICT,
    "payment_method_id" integer NOT NULL REFERENCES "payment_methods"("id") ON DELETE RESTRICT,
    "treasury_account_id" integer NOT NULL REFERENCES "treasury_accounts"("id") ON DELETE RESTRICT,
    "daily_closing_id" integer NOT NULL REFERENCES "daily_closings"("id") ON DELETE RESTRICT,
    "amount" numeric(14, 2) NOT NULL,
    "reference_number" varchar(120),
    "notes" text,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_customer_receipts_customer" ON "customer_receipts" ("customer_id", "created_at");
CREATE INDEX IF NOT EXISTS "idx_customer_receipts_shift" ON "customer_receipts" ("daily_closing_id");

CREATE TABLE IF NOT EXISTS "accounts" (
    "id" serial PRIMARY KEY NOT NULL,
    "code" varchar(30) NOT NULL UNIQUE,
    "name" varchar(120) NOT NULL,
    "account_type" "account_type" NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS "journal_entries" (
    "id" serial PRIMARY KEY NOT NULL,
    "entry_number" varchar(50) NOT NULL UNIQUE,
    "entry_date" timestamptz DEFAULT now() NOT NULL,
    "reference_type" varchar(50) NOT NULL,
    "reference_id" integer,
    "daily_closing_id" integer REFERENCES "daily_closings"("id"),
    "description" text NOT NULL,
    "total_debit" numeric(14, 2) NOT NULL,
    "total_credit" numeric(14, 2) NOT NULL,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_journal_entries_ref" ON "journal_entries" ("reference_type", "reference_id");
CREATE INDEX IF NOT EXISTS "idx_journal_entries_date" ON "journal_entries" ("entry_date");

CREATE TABLE IF NOT EXISTS "journal_lines" (
    "id" serial PRIMARY KEY NOT NULL,
    "journal_entry_id" integer NOT NULL REFERENCES "journal_entries"("id") ON DELETE CASCADE,
    "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
    "debit" numeric(14, 2) DEFAULT '0.00' NOT NULL,
    "credit" numeric(14, 2) DEFAULT '0.00' NOT NULL,
    "description" text
);

CREATE INDEX IF NOT EXISTS "idx_journal_lines_entry" ON "journal_lines" ("journal_entry_id");
CREATE INDEX IF NOT EXISTS "idx_journal_lines_account" ON "journal_lines" ("account_id");
