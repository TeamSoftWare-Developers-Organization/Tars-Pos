use crate::commands::auth::verify_password_impl;
use crate::db::{connect_db, ensure_accounting_schema};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemResetResult {
    pub success: bool,
    pub cleared_tables: usize,
    pub message: String,
}

/// التحقق من رمز الأدمن ثم تصفير جميع بيانات النظام (التقارير، الفواتير، المشتريات، المخزون، العملاء، الموردين، السجلات)
/// مع الإبقاء على المستخدمين، الأدوار، طرق الدفع، الخزائن، المخزن الرئيسي، إعدادات النظام، والترخيص.
pub async fn reset_all_system_data_db(admin_password: String) -> Result<SystemResetResult, String> {
    let pwd = admin_password.trim();
    if pwd.is_empty() {
        return Err("يرجى إدخال رمز الأدمن للتأكيد قبل حذف البيانات.".to_string());
    }

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    // 1. التحقق من رمز الأدمن عبر جدول users (Argon2id) أو الرمز الافتراضي admin123 عند غياب سجل admin
    let admin_hashes = client
        .query(
            "SELECT u.password_hash
             FROM users u
             LEFT JOIN roles r ON r.id = u.role_id
             WHERE u.is_active = true
               AND (LOWER(u.username) = 'admin' OR r.code = 'admin')",
            &[],
        )
        .await
        .unwrap_or_default();

    let mut verified = false;
    if !admin_hashes.is_empty() {
        for row in &admin_hashes {
            let hash: String = row.get(0);
            if hash.starts_with("$argon2") {
                if verify_password_impl(pwd, &hash).unwrap_or(false) {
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
            std::env::var("TARS_ADMIN_PASSWORD").unwrap_or_else(|_| "admin123".to_string());
        verified = pwd == fallback_admin;
    }

    if !verified {
        return Err("رمز الأدمن غير صحيح. تم إلغاء عملية حذف البيانات.".to_string());
    }

    // 2. حذف جميع البيانات التشغيلية والتقارير ضمن معاملة ذرية واحدة
    let tables_to_clear: &[&str] = &[
        "sales_invoice_items",
        "sales_invoices",
        "sales_return_items",
        "sales_returns",
        "purchase_invoice_items",
        "purchase_invoices",
        "purchase_return_items",
        "purchase_returns",
        "customer_receipts",
        "supplier_payments",
        "transport_expenses",
        "damaged_inventory_logs",
        "treasury_transactions",
        "journal_lines",
        "journal_entries",
        "stock_movements",
        "inventory_count_items",
        "inventory_counts",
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

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة حذف البيانات: {}", e))?;

    let mut existing_tables: Vec<&str> = Vec::new();
    for &tbl in tables_to_clear {
        let reg_row = tx
            .query_one("SELECT to_regclass($1)::text", &[&format!("public.{}", tbl)])
            .await
            .map_err(|e| format!("تعذر فحص الجدول {}: {}", tbl, e))?;
        let exists: Option<String> = reg_row.get(0);
        if exists.is_some() {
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
        tx.execute(&sql, &[])
            .await
            .map_err(|e| format!("فشل حذف البيانات من الجداول: {}", e))?;
    }

    // تصفير أرصدة الخزائن مع الإبقاء على حسابات الخزينة الأساسية
    let _ = tx
        .execute("UPDATE treasury_accounts SET current_balance = 0.00", &[])
        .await;

    tx.commit()
        .await
        .map_err(|e| format!("فشل تثبيت عملية حذف البيانات: {}", e))?;

    // ضمان وجود البيانات التأسيسية (المخزن الرئيسي، الخزائن، طرق الدفع، إعدادات 30%)
    let _ = ensure_accounting_schema(&client).await;

    Ok(SystemResetResult {
        success: true,
        cleared_tables: existing_tables.len(),
        message: format!(
            "تم حذف جميع البيانات والتقارير بنجاح ({} جدولاً) وتصفير أرصدة الخزائن مع الإبقاء على المستخدمين والإعدادات والترخيص.",
            existing_tables.len()
        ),
    })
}
