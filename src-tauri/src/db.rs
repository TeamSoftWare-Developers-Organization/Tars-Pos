use sea_orm::{ConnectOptions, Database, DatabaseConnection};
use std::env;
use tokio_postgres::{Client, NoTls};

/// إنشاء اتصال مباشر مع قاعدة بيانات PostgreSQL (tars_pos_db)
pub async fn connect_db() -> Result<Client, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL").map_err(|_| {
        "متغير البيئة DATABASE_URL غير موجود في ملف .env".to_string()
    })?;

    let (client, connection) = tokio_postgres::connect(&database_url, NoTls)
        .await
        .map_err(|e| {
            let detail = if let Some(db_err) = e.as_db_error() {
                format!(
                    "{} (SQLSTATE {}: {})",
                    db_err.message(),
                    db_err.code().code(),
                    db_err.detail().unwrap_or("بدون تفاصيل إضافية")
                )
            } else if let Some(src) = std::error::Error::source(&e) {
                format!("{} — {}", e, src)
            } else {
                e.to_string()
            };
            let diag = crate::embedded_pg::get_last_pg_diagnostic()
                .map(|d| format!(" | تشخيص المدمج: {}", d))
                .unwrap_or_default();
            format!("فشل الاتصال بقاعدة بيانات tars_pos_db: {}{}", detail, diag)
        })?;

    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("خطأ في اتصال PostgreSQL الخلفي: {}", e);
        }
    });

    Ok(client)
}

/// إنشاء اتصال SeaORM (Type-safe ORM) مع قاعدة بيانات PostgreSQL (tars_pos_db)
pub async fn connect_sea_orm() -> Result<DatabaseConnection, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL").map_err(|_| {
        "متغير البيئة DATABASE_URL غير موجود في ملف .env".to_string()
    })?;

    let mut opt = ConnectOptions::new(database_url);
    opt.max_connections(5)
        .min_connections(1)
        .sqlx_logging(false);

    Database::connect(opt).await.map_err(|e| {
        let diag = crate::embedded_pg::get_last_pg_diagnostic()
            .map(|d| format!(" | تشخيص المدمج: {}", d))
            .unwrap_or_default();
        format!(
            "فشل اتصال SeaORM بقاعدة بيانات tars_pos_db: {}{}",
            e, diag
        )
    })
}

/// ضمان تهيئة الجداول المحاسبية قبل تشغيل أوامر SeaORM
pub async fn ensure_accounting_schema_sea() -> Result<(), String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await
}

/// قراءة إعداد رقمي من جدول system_settings مع قيمة افتراضية آمنة
pub async fn get_setting_or_default(client: &Client, key: &str, default_val: &str) -> String {
    match client
        .query_opt("SELECT value FROM system_settings WHERE key = $1 LIMIT 1", &[&key])
        .await
    {
        Ok(Some(row)) => row.get::<_, String>(0),
        _ => default_val.to_string(),
    }
}

/// تهيئة جداول سندات القبض والقيود المحاسبية تلقائياً بشكل آمن عند الحاجة
pub async fn ensure_accounting_schema(client: &Client) -> Result<(), String> {
    let sql = r#"
        DO $$ BEGIN
            CREATE TYPE "public"."account_type" AS ENUM('asset', 'liability', 'equity', 'revenue', 'expense');
        EXCEPTION
            WHEN duplicate_object THEN null;
        END $$;

        ALTER TYPE "public"."stock_movement_type" ADD VALUE IF NOT EXISTS 'damaged';

        ALTER TABLE "products"
            ADD COLUMN IF NOT EXISTS "units_per_box" numeric(12, 3) DEFAULT '1.000' NOT NULL,
            ADD COLUMN IF NOT EXISTS "box_selling_price" numeric(12, 2);

        ALTER TABLE "sales_invoices"
            ADD COLUMN IF NOT EXISTS "due_date" timestamptz;

        ALTER TABLE "purchase_invoices"
            ADD COLUMN IF NOT EXISTS "due_date" timestamptz;

        ALTER TABLE "customers"
            ADD COLUMN IF NOT EXISTS "address" text;

        ALTER TABLE "daily_closings"
            ADD COLUMN IF NOT EXISTS "business_date" varchar(10),
            ADD COLUMN IF NOT EXISTS "total_cash_receipts" numeric(14, 2) DEFAULT '0.00' NOT NULL,
            ADD COLUMN IF NOT EXISTS "total_bank_receipts" numeric(14, 2) DEFAULT '0.00' NOT NULL,
            ADD COLUMN IF NOT EXISTS "total_sales_returns" numeric(14, 2) DEFAULT '0.00' NOT NULL;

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

        CREATE TABLE IF NOT EXISTS "journal_lines" (
            "id" serial PRIMARY KEY NOT NULL,
            "journal_entry_id" integer NOT NULL REFERENCES "journal_entries"("id") ON DELETE CASCADE,
            "account_id" integer NOT NULL REFERENCES "accounts"("id") ON DELETE RESTRICT,
            "debit" numeric(14, 2) DEFAULT '0.00' NOT NULL,
            "credit" numeric(14, 2) DEFAULT '0.00' NOT NULL,
            "description" text
        );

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

        ALTER TABLE "categories" ADD COLUMN IF NOT EXISTS "is_active" boolean DEFAULT true NOT NULL;
        ALTER TABLE "products" ADD COLUMN IF NOT EXISTS "category_id" integer;

        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1
                FROM pg_constraint
                WHERE conname = 'products_category_id_categories_id_fk'
            ) THEN
                ALTER TABLE "products"
                    ADD CONSTRAINT "products_category_id_categories_id_fk"
                    FOREIGN KEY ("category_id") REFERENCES "categories"("id")
                    ON DELETE SET NULL ON UPDATE NO ACTION;
            END IF;
        END $$;

        CREATE INDEX IF NOT EXISTS "idx_products_category_id" ON "products" ("category_id");

        CREATE SEQUENCE IF NOT EXISTS "sales_invoice_seq" START WITH 1 INCREMENT BY 1;
        SELECT setval(
            'sales_invoice_seq',
            GREATEST((SELECT COALESCE(MAX("id"), 0) FROM "sales_invoices"), 1),
            (SELECT COUNT(*) > 0 FROM "sales_invoices")
        );

        UPDATE "daily_closings"
        SET "business_date" = to_char("opened_at", 'YYYY-MM-DD')
        WHERE "business_date" IS NULL;

        UPDATE "treasury_accounts"
        SET "currency" = 'LYD'
        WHERE "currency" = 'EGP';

        INSERT INTO "system_settings" ("key", "value", "description") VALUES
            ('currency_code', 'LYD', 'العملة الافتراضية (الدينار الليبي)'),
            ('currency_symbol', 'د.ل', 'رمز عرض العملة')
        ON CONFLICT ("key") DO NOTHING;
        INSERT INTO "accounts" ("code", "name", "account_type") VALUES
            ('1010', 'خزينة الكاش الرئيسية', 'asset'),
            ('1020', 'الحساب البنكي / التحويلات', 'asset'),
            ('1100', 'ذمم العملاء (المدينون)', 'asset'),
            ('1200', 'المخزون السلعي', 'asset'),
            ('2010', 'ذمم الموردين (الدائنون)', 'liability'),
            ('4010', 'إيرادات المبيعات', 'revenue'),
            ('4020', 'مردودات المبيعات', 'revenue'),
            ('5010', 'تكلفة البضاعة المباعة', 'expense'),
            ('5020', 'مصروفات النقل والشحن', 'expense'),
            ('5030', 'خسائر تالف المخزون', 'expense')
        ON CONFLICT ("code") DO NOTHING;

        INSERT INTO "warehouses" ("code", "name", "is_main", "is_active") VALUES
            ('WH_MAIN', 'المخزن الرئيسي', true, true)
        ON CONFLICT ("code") DO NOTHING;

        INSERT INTO "treasury_accounts" ("code", "name", "type", "currency", "balance", "is_default", "is_active") VALUES
            ('MAIN_CASH', 'خزينة الكاش الرئيسية', 'cash_box', 'LYD', 0.00, true, true),
            ('MAIN_BANK', 'حساب البنك / التحويلات', 'bank_account', 'LYD', 0.00, false, true)
        ON CONFLICT ("code") DO NOTHING;

        INSERT INTO "payment_methods" ("code", "name", "treasury_account_id", "requires_reference", "is_active")
        SELECT 'cash', 'نقدي (كاش)', id, false, true FROM "treasury_accounts" WHERE "code" = 'MAIN_CASH'
        ON CONFLICT ("code") DO UPDATE SET "is_active" = true;

        INSERT INTO "payment_methods" ("code", "name", "treasury_account_id", "requires_reference", "is_active")
        SELECT 'bank_transfer', 'تحويل بنكي', id, true, true FROM "treasury_accounts" WHERE "code" = 'MAIN_BANK'
        ON CONFLICT ("code") DO UPDATE SET "is_active" = true;

        INSERT INTO "payment_methods" ("code", "name", "treasury_account_id", "requires_reference", "is_active")
        SELECT 'card', 'بطاقة مصرفية', id, true, true FROM "treasury_accounts" WHERE "code" = 'MAIN_BANK'
        ON CONFLICT ("code") DO UPDATE SET "is_active" = true;

        INSERT INTO "system_settings" ("key", "value", "description") VALUES
            ('target_profit_margin_percent', '30', 'الحد الأدنى المستهدف لهامش الربح (%)'),
            ('max_credit_ratio', '30', 'الحد الأقصى لنسبة المبيعات الآجلة (%)')
        ON CONFLICT ("key") DO NOTHING;
    "#;

    client
        .batch_execute(sql)
        .await
        .map_err(|e| format!("فشل تهيئة جداول المحاسبة وسندات القبض: {}", e))?;

    let _ = crate::commands::auth::ensure_default_admin_user(client).await;

    Ok(())
}
