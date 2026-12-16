ALTER TABLE "daily_closings"
    ADD COLUMN IF NOT EXISTS "total_sales_returns" numeric(14, 2) DEFAULT '0.00' NOT NULL;

CREATE TABLE IF NOT EXISTS "sales_returns" (
    "id" serial PRIMARY KEY NOT NULL,
    "return_number" varchar(50) NOT NULL UNIQUE,
    "original_invoice_id" integer REFERENCES "sales_invoices"("id") ON DELETE SET NULL,
    "customer_id" integer REFERENCES "customers"("id") ON DELETE SET NULL,
    "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
    "daily_closing_id" integer NOT NULL REFERENCES "daily_closings"("id") ON DELETE RESTRICT,
    "refund_method" varchar(30) NOT NULL,
    "total_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
    "reference_number" varchar(120),
    "notes" text,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_sales_returns_shift" ON "sales_returns" ("daily_closing_id");
CREATE INDEX IF NOT EXISTS "idx_sales_returns_invoice" ON "sales_returns" ("original_invoice_id");

CREATE TABLE IF NOT EXISTS "sales_return_items" (
    "id" serial PRIMARY KEY NOT NULL,
    "sales_return_id" integer NOT NULL REFERENCES "sales_returns"("id") ON DELETE CASCADE,
    "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
    "quantity" numeric(12, 3) NOT NULL,
    "unit_cost" numeric(12, 2) NOT NULL,
    "unit_price" numeric(12, 2) NOT NULL,
    "line_total" numeric(14, 2) NOT NULL
);

CREATE TABLE IF NOT EXISTS "purchase_returns" (
    "id" serial PRIMARY KEY NOT NULL,
    "return_number" varchar(50) NOT NULL UNIQUE,
    "original_purchase_id" integer REFERENCES "purchase_invoices"("id") ON DELETE SET NULL,
    "supplier_id" integer REFERENCES "suppliers"("id") ON DELETE SET NULL,
    "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
    "settlement_method" varchar(30) NOT NULL,
    "total_amount" numeric(14, 2) DEFAULT '0.00' NOT NULL,
    "reference_number" varchar(120),
    "notes" text,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_purchase_returns_invoice" ON "purchase_returns" ("original_purchase_id");

CREATE TABLE IF NOT EXISTS "purchase_return_items" (
    "id" serial PRIMARY KEY NOT NULL,
    "purchase_return_id" integer NOT NULL REFERENCES "purchase_returns"("id") ON DELETE CASCADE,
    "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
    "quantity" numeric(12, 3) NOT NULL,
    "unit_cost" numeric(12, 2) NOT NULL,
    "line_total" numeric(14, 2) NOT NULL
);

CREATE TABLE IF NOT EXISTS "backup_profiles" (
    "id" serial PRIMARY KEY NOT NULL,
    "name" varchar(120) NOT NULL UNIQUE,
    "db_type" varchar(30) NOT NULL,
    "host" varchar(150),
    "port" integer,
    "database_name" varchar(150),
    "username" varchar(120),
    "password" text,
    "sqlite_file_path" text,
    "backup_dir" text DEFAULT './backups' NOT NULL,
    "is_default" boolean DEFAULT false NOT NULL,
    "is_active" boolean DEFAULT true NOT NULL,
    "last_backup_at" timestamptz,
    "last_status" varchar(30),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

INSERT INTO "accounts" ("code", "name", "account_type") VALUES
    ('2010', 'ذمم الموردين (الدائنون)', 'liability'),
    ('4020', 'مردودات المبيعات', 'revenue')
ON CONFLICT ("code") DO NOTHING;
