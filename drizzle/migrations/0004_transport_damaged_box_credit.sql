ALTER TYPE "public"."stock_movement_type" ADD VALUE IF NOT EXISTS 'damaged';

ALTER TABLE "products"
    ADD COLUMN IF NOT EXISTS "units_per_box" numeric(12, 3) DEFAULT '1.000' NOT NULL,
    ADD COLUMN IF NOT EXISTS "box_selling_price" numeric(12, 2);

ALTER TABLE "sales_invoices"
    ADD COLUMN IF NOT EXISTS "due_date" timestamptz;

ALTER TABLE "purchase_invoices"
    ADD COLUMN IF NOT EXISTS "due_date" timestamptz;

CREATE TABLE IF NOT EXISTS "transport_expenses" (
    "id" serial PRIMARY KEY NOT NULL,
    "expense_number" varchar(50) NOT NULL UNIQUE,
    "daily_closing_id" integer REFERENCES "daily_closings"("id") ON DELETE RESTRICT,
    "purchase_invoice_id" integer REFERENCES "purchase_invoices"("id") ON DELETE SET NULL,
    "payment_method_id" integer NOT NULL REFERENCES "payment_methods"("id") ON DELETE RESTRICT,
    "treasury_account_id" integer NOT NULL REFERENCES "treasury_accounts"("id") ON DELETE RESTRICT,
    "payment_method_code" varchar(30) NOT NULL,
    "amount" numeric(14, 2) NOT NULL,
    "carrier_name" varchar(150),
    "reference_number" varchar(120),
    "notes" text,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_transport_expenses_shift" ON "transport_expenses" ("daily_closing_id");

CREATE TABLE IF NOT EXISTS "damaged_inventory" (
    "id" serial PRIMARY KEY NOT NULL,
    "record_number" varchar(50) NOT NULL UNIQUE,
    "warehouse_id" integer NOT NULL REFERENCES "warehouses"("id") ON DELETE RESTRICT,
    "product_id" integer NOT NULL REFERENCES "products"("id") ON DELETE RESTRICT,
    "quantity" numeric(12, 3) NOT NULL,
    "unit_cost" numeric(12, 2) NOT NULL,
    "total_loss" numeric(14, 2) NOT NULL,
    "reason" text NOT NULL,
    "damaged_at" timestamptz DEFAULT now() NOT NULL,
    "created_by_user_id" integer REFERENCES "users"("id"),
    "created_at" timestamptz DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_damaged_inventory_product" ON "damaged_inventory" ("product_id", "damaged_at");

INSERT INTO "accounts" ("code", "name", "account_type") VALUES
    ('5020', 'مصروفات النقل والشحن', 'expense'),
    ('5030', 'خسائر تالف المخزون', 'expense')
ON CONFLICT ("code") DO NOTHING;
