use crate::commands::auth::verify_password_impl;
use crate::db::{connect_sea_orm, ensure_accounting_schema_sea};
use crate::entities::{treasury_accounts, users};
use chrono::Local;
use rust_decimal::Decimal;
use sea_orm::sea_query::{Expr, Func};
use sea_orm::{
    ColumnTrait, Condition, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult,
    QueryFilter, Statement, TransactionTrait,
};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemResetResult {
    pub success: bool,
    pub cleared_tables: usize,
    pub message: String,
}

#[derive(Debug, FromQueryResult)]
struct RegClassRow {
    reg: Option<String>,
}

/// التحقق من رمز الأدمن عبر SeaORM ثم تصفير جميع بيانات النظام (التقارير، الفواتير، المشتريات، المخزون، العملاء، الموردين، السجلات)
/// مع الإبقاء على المستخدمين، الأدوار، طرق الدفع، الخزائن، المخزن الرئيسي، إعدادات النظام، والترخيص.
pub async fn reset_all_system_data_db(admin_password: String) -> Result<SystemResetResult, String> {
    let pwd = admin_password.trim();
    if pwd.is_empty() {
        return Err("يرجى إدخال رمز الأدمن للتأكيد قبل حذف البيانات.".to_string());
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    // 1. التحقق من رمز الأدمن عبر جدول users (SeaORM + Argon2id)
    let admin_users = users::Entity::find()
        .filter(users::Column::IsActive.eq(true))
        .filter(
            Condition::any()
                .add(Expr::expr(Func::lower(Expr::col(users::Column::Username))).eq("admin"))
                .add(Expr::expr(Func::lower(Expr::col(users::Column::Role))).eq("admin")),
        )
        .all(&db)
        .await
        .map_err(|e| format!("تعذر التحقق من حساب الأدمن: {}", e))?;

    let mut verified = false;
    if !admin_users.is_empty() {
        for user in &admin_users {
            let hash = user.password_hash.trim();
            if hash.starts_with("$argon2") {
                if verify_password_impl(pwd, hash).unwrap_or(false) {
                    verified = true;
                    break;
                }
            } else if pwd == hash {
                verified = true;
                break;
            }
        }
    } else {
        let fallback_admin =
            std::env::var("TARS_ADMIN_PASSWORD").unwrap_or_else(|_| "admin".to_string());
        verified = pwd == fallback_admin;
    }

    if !verified {
        return Err("رمز الأدمن غير صحيح. تم إلغاء عملية حذف البيانات.".to_string());
    }

    // 2. حذف جميع البيانات التشغيلية والتقارير ضمن معاملة ذرية واحدة
    let tables_to_clear: &[&str] = &[
        "invoice_payments",
        "sales_invoice_items",
        "sales_invoices",
        "sales_return_items",
        "sales_returns",
        "purchase_invoice_items",
        "purchase_invoices",
        "purchase_return_items",
        "purchase_returns",
        "customer_receipts",
        "transport_expenses",
        "damaged_inventory",
        "treasury_transactions",
        "journal_lines",
        "journal_entries",
        "stock_movements",
        "periodic_inventory_items",
        "periodic_inventories",
        "warehouse_stock",
        "daily_closings",
        "ai_insights_predictions",
        "backup_logs",
        "user_audit_logs",
        "products",
        "categories",
        "customers",
        "suppliers",
    ];

    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة حذف البيانات: {}", e))?;

    let mut existing_tables: Vec<&str> = Vec::new();
    for &tbl in tables_to_clear {
        let reg_row = RegClassRow::find_by_statement(Statement::from_sql_and_values(
            DatabaseBackend::Postgres,
            "SELECT to_regclass($1)::text AS reg",
            [format!("public.{}", tbl).into()],
        ))
        .one(&tx)
        .await
        .map_err(|e| format!("تعذر فحص الجدول {}: {}", tbl, e))?;

        if reg_row.and_then(|r| r.reg).is_some() {
            existing_tables.push(tbl);
        }
    }

    if !existing_tables.is_empty() {
        let joined = existing_tables
            .iter()
            .map(|t| format!("\"{}\"", t))
            .collect::<Vec<_>>()
            .join(", ");
        let sql = format!("TRUNCATE TABLE {} RESTART IDENTITY CASCADE", joined);
        tx.execute_unprepared(&sql)
            .await
            .map_err(|e| format!("فشل حذف البيانات من الجداول: {}", e))?;
    }

    // تصفير أرصدة الخزائن عبر SeaORM مع الإبقاء على حسابات الخزينة الأساسية
    let _ = treasury_accounts::Entity::update_many()
        .col_expr(treasury_accounts::Column::Balance, Expr::value(Decimal::ZERO))
        .col_expr(
            treasury_accounts::Column::UpdatedAt,
            Expr::value(Local::now().naive_local()),
        )
        .exec(&tx)
        .await;

    let _ = tx
        .execute_unprepared(
            "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = 'sales_invoice_seq') THEN PERFORM setval('sales_invoice_seq', 1, false); END IF; END $$;",
        )
        .await;

    tx.commit()
        .await
        .map_err(|e| format!("فشل تثبيت عملية حذف البيانات: {}", e))?;

    // ضمان وجود البيانات التأسيسية (المخزن الرئيسي، الخزائن، طرق الدفع، إعدادات 30%)
    let _ = ensure_accounting_schema_sea().await;

    Ok(SystemResetResult {
        success: true,
        cleared_tables: existing_tables.len(),
        message: format!(
            "تم حذف جميع البيانات والتقارير بنجاح ({} جدولاً) وتصفير أرصدة الخزائن مع الإبقاء على المستخدمين والإعدادات والترخيص.",
            existing_tables.len()
        ),
    })
}
