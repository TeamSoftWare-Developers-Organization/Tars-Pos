pub mod commands;
pub mod db;
pub mod embedded_pg;
pub mod entities;
pub mod licensing;
pub mod validations;
pub mod financial_validator;

use commands::ai_engine::{
    run_ai_engine_async, run_ai_engine_with_resource_dir_async, AiEngineRunResult,
    RunAiEngineRequest,
};
use commands::auth::{
    authenticate_user_db, create_user_db, hash_password_impl, list_user_audit_logs_db,
    list_users_db, toggle_user_active_db, verify_password_impl, AuthenticatedUserSession,
    CreateUserRequest, UserAuditLogDto, UserDto,
};
use commands::backup::{
    restore_database_backup_safe, RestoreBackupRequest, RestoreBackupResult,
};
use commands::backup_and_ai::{
    delete_backup_profile_db, get_backup_logs_db, invoke_python_ai_engine,
    list_backup_profiles_db, reset_all_operational_data_db, restore_database_backup_file,
    run_database_backup, run_profile_backup_db, save_backup_profile_db, AiEngineResult,
    BackupLogDto, BackupProfileDto, BackupResult, ResetAllDataResult, SaveBackupProfileRequest,
};
use commands::daily_closing::{
    calculate_daily_closing_db, get_active_daily_closing_snapshot_db,
    get_daily_closing_history_db, ActiveDailyClosingSnapshot, DailyClosingSummary,
};
use commands::inventory::{
    inventory_conduct_periodic_count_db, inventory_create_category_db, inventory_create_product_db,
    inventory_create_purchase_invoice_db, inventory_create_supplier_db,
    inventory_delete_category_db, inventory_delete_product_db, inventory_fetch_workspace_data_db,
    inventory_get_credit_purchase_statements_db, inventory_list_categories_db,
    inventory_pay_purchase_invoice_db,
    inventory_update_product_db, ConductPeriodicInventoryInput, CreateCategoryInput,
    CreateProductInput, CreatePurchaseInvoiceInput, CreateSupplierInput, CreditPurchaseFilterInput,
    CreditPurchaseInvoiceDto, CreditPurchaseStatementsDto, InventoryCategoryDto,
    InventoryProductDto, InventorySupplierDto, InventoryWorkspaceDataDto, PayPurchaseInvoiceInput,
    UpdateProductInput,
};
use commands::invoice_audit::{verify_invoice_with_db, InvoiceAuditReport, InvoiceAuditRequest};
use commands::operations::{
    create_purchase_credit_invoice_db, create_transport_expense_db, get_operations_logs_db,
    get_sales_invoice_details_db, get_sales_invoices_archive_db, record_damaged_inventory_db,
    CreatePurchaseCreditInvoiceRequest, CreatePurchaseCreditInvoiceResult,
    CreateTransportExpenseRequest, DamagedInventoryDto, OperationsLogsDto,
    RecordDamagedInventoryRequest, SalesArchiveFilter, SalesArchiveResponse,
    SalesInvoiceDetailsDto, TransportExpenseDto,
};
use commands::printer::print_raw_receipt_linux_impl;
use commands::returns::{
    create_purchase_return_db, create_sales_return_db, get_returns_bootstrap_data_db,
    CreatePurchaseReturnRequest, CreatePurchaseReturnResult, CreateSalesReturnRequest,
    CreateSalesReturnResult, ReturnsBootstrapData,
};
use validations::{
    calculate_daily_closing_variances_from_request, DailyClosingVariances,
    DailyClosingVariancesRequest,
};
use commands::sales_and_receipts::{
    archive_customer_db, create_customer_db, create_customer_receipt_db,
    create_sales_invoice_db, get_customer_statement_db, get_customers_with_debts_db,
    get_pos_bootstrap_data_db, open_daily_shift_db, update_customer_db, CreateCustomerRequest,
    CreateCustomerReceiptRequest, CreateCustomerReceiptResult, CreateSalesInvoiceRequest,
    CreateSalesInvoiceResult, CustomerDebtDto, CustomerStatementEntryDto, OpenShiftDto,
    PosBootstrapData, UpdateCustomerRequest,
};
use commands::system_reset::{reset_all_system_data_db, SystemResetResult};
use commands::updater::{GitUpdateSummary, UpdateCheckResult};

// ==========================================
// أوامر Tauri الرسمية (تُفعّل مع feature = "desktop")
// توضع في وحدة فرعية لتفادي تعارض ماكرو Tauri v2 في جذر المكتبة (E0255)
// ==========================================
pub mod tauri_commands {
    use super::*;

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn verify_invoice(request: InvoiceAuditRequest) -> Result<InvoiceAuditReport, String> {
    verify_invoice_with_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn calculate_daily_closing_variances(
    request: DailyClosingVariancesRequest,
) -> Result<DailyClosingVariances, String> {
    calculate_daily_closing_variances_from_request(&request)
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn calculate_daily_closing(
    daily_closing_id: i32,
    actual_cash_counted: Option<String>,
) -> Result<DailyClosingSummary, String> {
    calculate_daily_closing_db(daily_closing_id, actual_cash_counted, false, None, None).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn close_daily_shift(
    daily_closing_id: i32,
    actual_cash_counted: String,
    closed_by_user_id: Option<i32>,
    notes: Option<String>,
) -> Result<DailyClosingSummary, String> {
    calculate_daily_closing_db(
        daily_closing_id,
        Some(actual_cash_counted),
        true,
        closed_by_user_id,
        notes,
    )
    .await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_database_backup(backup_type: Option<String>) -> Result<BackupResult, String> {
    let _ = backup_type;
    run_database_backup().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn restore_database_backup(
    request: RestoreBackupRequest,
) -> Result<RestoreBackupResult, String> {
    restore_database_backup_safe(request).await
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn run_ai_engine(
    app: tauri::AppHandle,
    request: Option<RunAiEngineRequest>,
) -> Result<AiEngineRunResult, String> {
    use tauri::Manager;
    let res_dir = app.path().resource_dir().ok();
    run_ai_engine_with_resource_dir_async(request, res_dir).await
}

#[cfg(not(feature = "desktop"))]
pub async fn run_ai_engine(
    request: Option<RunAiEngineRequest>,
) -> Result<AiEngineRunResult, String> {
    run_ai_engine_async(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn run_local_ai_engine(task: Option<String>) -> Result<AiEngineResult, String> {
    invoke_python_ai_engine(task).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_sales_invoice(
    request: CreateSalesInvoiceRequest,
) -> Result<CreateSalesInvoiceResult, String> {
    create_sales_invoice_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_customer_receipt(
    request: CreateCustomerReceiptRequest,
) -> Result<CreateCustomerReceiptResult, String> {
    create_customer_receipt_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_customers_with_debts(only_debtors: bool) -> Result<Vec<CustomerDebtDto>, String> {
    get_customers_with_debts_db(only_debtors).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_customer(request: CreateCustomerRequest) -> Result<CustomerDebtDto, String> {
    create_customer_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn update_customer(request: UpdateCustomerRequest) -> Result<CustomerDebtDto, String> {
    update_customer_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn archive_customer(customer_id: i32) -> Result<bool, String> {
    archive_customer_db(customer_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_customer_statement(
    customer_id: i32,
) -> Result<Vec<CustomerStatementEntryDto>, String> {
    get_customer_statement_db(customer_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn open_daily_shift(
    opening_cash_balance: String,
    opened_by_user_id: Option<i32>,
) -> Result<OpenShiftDto, String> {
    open_daily_shift_db(opening_cash_balance, opened_by_user_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_pos_bootstrap_data() -> Result<PosBootstrapData, String> {
    get_pos_bootstrap_data_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn hash_password(password: String) -> Result<String, String> {
    tokio::task::spawn_blocking(move || hash_password_impl(&password))
        .await
        .map_err(|e| format!("خطأ في خيط تشفير كلمة المرور: {}", e))?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn verify_password(password: String, password_hash: String) -> Result<bool, String> {
    tokio::task::spawn_blocking(move || verify_password_impl(&password, &password_hash))
        .await
        .map_err(|e| format!("خطأ في خيط التحقق من كلمة المرور: {}", e))?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn authenticate_user(
    username: String,
    password: String,
) -> Result<AuthenticatedUserSession, String> {
    authenticate_user_db(username, password).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_users() -> Result<Vec<UserDto>, String> {
    list_users_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_user(
    input: CreateUserRequest,
    actor_username: Option<String>,
) -> Result<UserDto, String> {
    create_user_db(input, actor_username).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn toggle_user_active(
    target_user_id: i32,
    is_active: bool,
    actor_user_id: Option<i32>,
    actor_username: Option<String>,
) -> Result<UserDto, String> {
    toggle_user_active_db(target_user_id, is_active, actor_user_id, actor_username).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_user_audit_logs(
    action: Option<String>,
    search: Option<String>,
) -> Result<Vec<UserAuditLogDto>, String> {
    list_user_audit_logs_db(action, search).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn print_raw_receipt_linux(
    receipt_text: String,
    printer_name: Option<String>,
) -> Result<String, String> {
    tokio::task::spawn_blocking(move || print_raw_receipt_linux_impl(receipt_text, printer_name))
        .await
        .map_err(|e| format!("خطأ في خيط الطباعة الصامتة: {}", e))?
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_daily_closing_history() -> Result<Vec<DailyClosingSummary>, String> {
    get_daily_closing_history_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_active_daily_closing_snapshot() -> Result<ActiveDailyClosingSnapshot, String> {
    get_active_daily_closing_snapshot_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_sales_return(
    request: CreateSalesReturnRequest,
) -> Result<CreateSalesReturnResult, String> {
    create_sales_return_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_purchase_return(
    request: CreatePurchaseReturnRequest,
) -> Result<CreatePurchaseReturnResult, String> {
    create_purchase_return_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_returns_bootstrap_data() -> Result<ReturnsBootstrapData, String> {
    get_returns_bootstrap_data_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn list_backup_profiles() -> Result<Vec<BackupProfileDto>, String> {
    list_backup_profiles_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn save_backup_profile(
    request: SaveBackupProfileRequest,
) -> Result<BackupProfileDto, String> {
    save_backup_profile_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn delete_backup_profile(profile_id: i32) -> Result<(), String> {
    delete_backup_profile_db(profile_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn run_profile_backup(profile_id: i32) -> Result<BackupResult, String> {
    run_profile_backup_db(profile_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_backup_logs() -> Result<Vec<BackupLogDto>, String> {
    get_backup_logs_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_transport_expense(
    request: CreateTransportExpenseRequest,
) -> Result<TransportExpenseDto, String> {
    create_transport_expense_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn create_purchase_credit_invoice(
    request: CreatePurchaseCreditInvoiceRequest,
) -> Result<CreatePurchaseCreditInvoiceResult, String> {
    create_purchase_credit_invoice_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn record_damaged_inventory(
    request: RecordDamagedInventoryRequest,
) -> Result<DamagedInventoryDto, String> {
    record_damaged_inventory_db(request).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_sales_invoices_archive(
    filter: SalesArchiveFilter,
) -> Result<SalesArchiveResponse, String> {
    get_sales_invoices_archive_db(filter).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_sales_invoice_details(invoice_id: i32) -> Result<SalesInvoiceDetailsDto, String> {
    get_sales_invoice_details_db(invoice_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn get_operations_logs() -> Result<OperationsLogsDto, String> {
    get_operations_logs_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_fetch_workspace_data() -> Result<InventoryWorkspaceDataDto, String> {
    inventory_fetch_workspace_data_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_create_product(
    input: CreateProductInput,
) -> Result<InventoryProductDto, String> {
    inventory_create_product_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_create_supplier(
    input: CreateSupplierInput,
) -> Result<InventorySupplierDto, String> {
    inventory_create_supplier_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_create_purchase_invoice(
    input: CreatePurchaseInvoiceInput,
) -> Result<i32, String> {
    inventory_create_purchase_invoice_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_conduct_periodic_count(
    input: ConductPeriodicInventoryInput,
) -> Result<i32, String> {
    inventory_conduct_periodic_count_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_update_product(
    input: UpdateProductInput,
) -> Result<InventoryProductDto, String> {
    inventory_update_product_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_delete_product(product_id: i32) -> Result<bool, String> {
    inventory_delete_product_db(product_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_list_categories() -> Result<Vec<InventoryCategoryDto>, String> {
    inventory_list_categories_db().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_create_category(
    input: CreateCategoryInput,
) -> Result<InventoryCategoryDto, String> {
    inventory_create_category_db(input).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_delete_category(category_id: i32) -> Result<bool, String> {
    inventory_delete_category_db(category_id).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn reset_all_system_data(admin_password: String) -> Result<SystemResetResult, String> {
    reset_all_system_data_db(admin_password).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_get_credit_purchase_statements(
    filter: Option<CreditPurchaseFilterInput>,
) -> Result<CreditPurchaseStatementsDto, String> {
    inventory_get_credit_purchase_statements_db(filter).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn inventory_pay_purchase_invoice(
    input: PayPurchaseInvoiceInput,
) -> Result<CreditPurchaseInvoiceDto, String> {
    inventory_pay_purchase_invoice_db(input).await
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<UpdateCheckResult, String> {
    commands::updater::check_for_updates_impl(&app).await
}

#[cfg(not(feature = "desktop"))]
pub async fn check_for_updates() -> Result<UpdateCheckResult, String> {
    commands::updater::check_for_updates_stub().await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn check_git_updates() -> Result<GitUpdateSummary, String> {
    commands::updater::check_git_updates_impl().await
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn download_and_install_update(
    app: tauri::AppHandle,
    auto_restart: Option<bool>,
) -> Result<String, String> {
    commands::updater::download_and_install_update_impl(&app, auto_restart.unwrap_or(false)).await
}

#[cfg(not(feature = "desktop"))]
pub async fn download_and_install_update(auto_restart: Option<bool>) -> Result<String, String> {
    let _ = auto_restart;
    Err("التحديث التلقائي متاح فقط داخل تطبيق سطح المكتب Tauri.".to_string())
}

#[cfg(feature = "desktop")]
#[tauri::command]
pub async fn restart_app(app: tauri::AppHandle) -> Result<(), String> {
    app.restart();
}

#[cfg(not(feature = "desktop"))]
pub async fn restart_app() -> Result<(), String> {
    Err("إعادة التشغيل متاحة فقط داخل تطبيق سطح المكتب Tauri.".to_string())
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn reset_all_operational_data(
    admin_secret: String,
) -> Result<ResetAllDataResult, String> {
    reset_all_operational_data_db(admin_secret).await
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub async fn pick_backup_file() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(commands::backup::pick_backup_file_blocking)
        .await
        .map_err(|e| format!("خطأ داخلي أثناء فتح مستعرض الملفات: {}", e))?
}

} // mod tauri_commands

#[cfg(feature = "desktop")]
pub fn run() {
    use embedded_pg::{
        ensure_database_and_migrations, resolve_pg_bin_dir, start_embedded_postgres,
        stop_embedded_postgres, EmbeddedPgConfig, PgRuntimeState,
    };
    use std::sync::Mutex;
    use tauri::Manager;

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(PgRuntimeState {
            config: Mutex::new(EmbeddedPgConfig::default()),
        })
        .setup(|app| {
            let res_dir = app.path().resource_dir().ok();
            let bin_dir = resolve_pg_bin_dir(res_dir.as_deref());

            // إتاحة أدوات PostgreSQL المدمجة (pg_dump / pg_restore / psql) لجميع وحدات النسخ الاحتياطي والذكاء الاصطناعي
            if bin_dir.exists() {
                std::env::set_var("PG_BIN_DIR", &bin_dir);
                let sep = if cfg!(windows) { ";" } else { ":" };
                let current_path = std::env::var("PATH").unwrap_or_default();
                std::env::set_var("PATH", format!("{}{}{}", bin_dir.display(), sep, current_path));
            }

            // نطاق Mutex قصير ومحدود لاستخراج نسخة قبل تشغيل pg_ctl
            let cfg_clone = {
                let state = app.state::<PgRuntimeState>();
                let mut guard = state.config.lock().unwrap();
                guard.bin_dir = bin_dir;
                guard.clone()
            };

            match start_embedded_postgres(&cfg_clone) {
                Ok(started) => {
                    if started {
                        let state = app.state::<PgRuntimeState>();
                        let mut guard = state.config.lock().unwrap();
                        guard.started_by_app = true;
                    }
                    if let Err(err) = ensure_database_and_migrations(&cfg_clone, res_dir.as_deref()) {
                        embedded_pg::set_last_pg_diagnostic(err);
                    }
                }
                Err(err) => {
                    embedded_pg::set_last_pg_diagnostic(err);
                }
            }
            if std::env::var("DATABASE_URL").is_err() {
                std::env::set_var(
                    "DATABASE_URL",
                    format!(
                        "postgresql://tars_user:strong_password@{}:{}/tars_pos_db",
                        cfg_clone.host, cfg_clone.port
                    ),
                );
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            tauri_commands::verify_invoice,
            tauri_commands::calculate_daily_closing_variances,
            tauri_commands::calculate_daily_closing,
            tauri_commands::close_daily_shift,
            tauri_commands::get_daily_closing_history,
            tauri_commands::get_active_daily_closing_snapshot,
            tauri_commands::create_database_backup,
            tauri_commands::restore_database_backup,
            tauri_commands::run_ai_engine,
            tauri_commands::run_local_ai_engine,
            tauri_commands::create_sales_invoice,
            tauri_commands::create_customer_receipt,
            tauri_commands::get_customers_with_debts,
            tauri_commands::create_customer,
            tauri_commands::update_customer,
            tauri_commands::archive_customer,
            tauri_commands::get_customer_statement,
            tauri_commands::open_daily_shift,
            tauri_commands::get_pos_bootstrap_data,
            tauri_commands::print_raw_receipt_linux,
            tauri_commands::hash_password,
            tauri_commands::verify_password,
            tauri_commands::authenticate_user,
            tauri_commands::list_users,
            tauri_commands::create_user,
            tauri_commands::toggle_user_active,
            tauri_commands::list_user_audit_logs,
            tauri_commands::create_sales_return,
            tauri_commands::create_purchase_return,
            tauri_commands::get_returns_bootstrap_data,
            tauri_commands::list_backup_profiles,
            tauri_commands::save_backup_profile,
            tauri_commands::delete_backup_profile,
            tauri_commands::run_profile_backup,
            tauri_commands::get_backup_logs,
            tauri_commands::create_transport_expense,
            tauri_commands::create_purchase_credit_invoice,
            tauri_commands::record_damaged_inventory,
            tauri_commands::get_sales_invoices_archive,
            tauri_commands::get_sales_invoice_details,
            tauri_commands::get_operations_logs,
            tauri_commands::inventory_fetch_workspace_data,
            tauri_commands::inventory_create_product,
            tauri_commands::inventory_create_supplier,
            tauri_commands::inventory_create_purchase_invoice,
            tauri_commands::inventory_conduct_periodic_count,
            tauri_commands::inventory_update_product,
            tauri_commands::inventory_delete_product,
            tauri_commands::inventory_list_categories,
            tauri_commands::inventory_create_category,
            tauri_commands::inventory_delete_category,
            tauri_commands::reset_all_system_data,
            tauri_commands::inventory_get_credit_purchase_statements,
            tauri_commands::inventory_pay_purchase_invoice,
            tauri_commands::check_for_updates,
            tauri_commands::check_git_updates,
            tauri_commands::download_and_install_update,
            tauri_commands::restart_app,
            tauri_commands::reset_all_operational_data,
            tauri_commands::pick_backup_file,
            licensing::check_app_license,
            licensing::activate_app_license,
        ])
        .build(tauri::generate_context!())
        .expect("خطأ أثناء تهيئة تطبيق Tars POS عبر Tauri");

    app.run(|app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            let cfg_clone = {
                let state = app_handle.state::<PgRuntimeState>();
                let guard = state.config.lock().unwrap();
                guard.clone()
            };
            let _ = stop_embedded_postgres(&cfg_clone);
        }
    });
}

// ==========================================
// اختبارات الوحدة الصارمة لنواة Tars POS المالية
// ==========================================
#[cfg(test)]
mod tests {
    use super::commands::daily_closing::compute_closing_math;
    use super::commands::invoice_audit::{
        evaluate_invoice, InvoiceAuditRequest, InvoiceItemInput, InvoicePaymentInput,
    };
    use rust_decimal_macros::dec;

    #[test]
    fn test_invoice_audit_separates_cash_and_bank_and_checks_30_percent() {
        let req = InvoiceAuditRequest {
            items: vec![
                InvoiceItemInput {
                    product_id: 1,
                    product_name: "زيت محرك تخليقي 5W-30 (4 لتر)".to_string(),
                    quantity: "2.000".to_string(),
                    unit_cost: "500.00".to_string(),
                    unit_price: "700.00".to_string(), // هامش الربح 40% (> 30%)
                    discount: "0.00".to_string(),
                },
                InvoiceItemInput {
                    product_id: 2,
                    product_name: "فلتر زيت أصلي OEM".to_string(),
                    quantity: "1.000".to_string(),
                    unit_cost: "100.00".to_string(),
                    unit_price: "150.00".to_string(), // هامش الربح 50% (> 30%)
                    discount: "0.00".to_string(),
                },
            ],
            discount_amount: "50.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "1500.00".to_string(), // (1400 + 150) - 50 = 1500
            payments: vec![
                InvoicePaymentInput {
                    payment_method_code: "cash".to_string(),
                    amount: "900.00".to_string(),
                    reference_number: None,
                },
                InvoicePaymentInput {
                    payment_method_code: "bank_transfer".to_string(),
                    amount: "600.00".to_string(),
                    reference_number: Some("INSTA-998877".to_string()),
                },
            ],
            customer_current_debt: Some("0.00".to_string()),
            customer_credit_limit: Some("5000.00".to_string()),
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(report.is_valid, "Errors: {:?}", report.errors);
        assert_eq!(report.calculated_total, "1500.00");
        assert_eq!(report.cash_paid, "900.00");
        assert_eq!(report.bank_transfer_paid, "600.00");
        assert_eq!(report.remaining_credit, "0.00");
        assert!(report.warnings.is_empty(), "Warnings: {:?}", report.warnings);
    }

    #[test]
    fn test_bank_transfer_requires_reference_and_low_margin_warns() {
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 3,
                product_name: "تيل فرامل أمامي".to_string(),
                quantity: "1".to_string(),
                unit_cost: "1000.00".to_string(),
                unit_price: "1150.00".to_string(), // هامش 15% فقط (< 30%)
                discount: "0.00".to_string(),
            }],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "1150.00".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "bank_transfer".to_string(),
                amount: "500.00".to_string(),
                reference_number: None, // مفقود! يجب أن يرفض
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(!report.is_valid);
        assert_eq!(report.warnings.len(), 2); // تحذير هامش أقل من 30% + تحذير نسبة الآجل فوق 30%
    }

    #[test]
    fn test_daily_closing_separates_cash_drawer_from_transfers() {
        let summary = compute_closing_math(
            1,
            dec!(1000.00), // رصيد افتتاحي في الدرج
            dec!(4500.00), // مبيعات كاش
            dec!(500.00),  // سندات قبض كاش
            dec!(300.00),  // مصروفات كاش
            dec!(2800.00), // تحويلات بنكية مبيعات (لا تدخل الدرج!)
            dec!(200.00),  // سندات قبض تحويل بنكي (لا تدخل الدرج!)
            dec!(1200.00), // مدفوعات بطاقة (لا تدخل الدرج!)
            Some(dec!(5680.00)), // جرد فعلي للكاش (عجز -20)
            "closed",
        );

        // المتوقع في الدرج = 1000 + 4500 + 500 - 300 = 5700.00
        assert_eq!(summary.expected_cash_in_drawer, "5700.00");
        assert_eq!(summary.cash_difference.as_deref(), Some("-20.00"));
        assert_eq!(summary.bank_transfer_total, "3000.00");
        assert_eq!(summary.card_payments_total, "1200.00");
        assert_eq!(summary.total_non_cash, "4200.00");
        // إجمالي مبيعات اليوم بكل القنوات = 4500 كاش + 2800 تحويل + 1200 بطاقة = 8500.00
        assert_eq!(summary.total_revenue_all_channels, "8500.00");
    }

    #[test]
    fn test_ai_engine_resolves_python_and_validates_script_path() {
        use super::commands::ai_engine::{resolve_ai_script_path, resolve_python_bin};

        assert_eq!(
            resolve_python_bin(Some("./ai-engine/.venv/bin/python")),
            "./ai-engine/.venv/bin/python"
        );
        let auto_bin = resolve_python_bin(None);
        assert!(
            auto_bin == "python3"
                || auto_bin == "python"
                || auto_bin.ends_with("/.venv/bin/python")
                || auto_bin.ends_with("/.venv/Scripts/python.exe"),
            "Unexpected python bin: {}",
            auto_bin
        );

        let missing = resolve_ai_script_path(Some("./ai-engine/non_existent_script.py"));
        assert!(missing.is_err());

        let valid = resolve_ai_script_path(None);
        assert!(valid.is_ok(), "Expected main.py to exist: {:?}", valid);
    }

    #[test]
    fn test_financial_validator_credit_limit_and_double_entry() {
        use super::financial_validator::{
            build_receipt_journal_lines, build_sales_journal_lines, parse_positive_decimal,
            validate_credit_limit, validate_double_entry, JournalLineSpec, LiquidityChannel,
        };

        // 1. منع القيم السالبة أو الصفرية
        assert!(parse_positive_decimal("0", "amount").is_err());
        assert!(parse_positive_decimal("-50.00", "amount").is_err());
        assert_eq!(parse_positive_decimal("125.50", "amount").unwrap(), dec!(125.50));

        // 2. فحص حد الائتمان
        assert!(validate_credit_limit(dec!(3000), dec!(1500), dec!(5000)).is_ok());
        assert!(validate_credit_limit(dec!(4000), dec!(1500), dec!(5000)).is_err());

        // 3. توازن القيد المزدوج للدفع المختلط (كاش + تحويل + آجل)
        let lines = build_sales_journal_lines(
            "INV-TEST-1",
            dec!(400.00), // كاش
            dec!(350.00), // تحويل
            dec!(250.00), // آجل
            dec!(1000.00), // إجمالي الإيراد
            dec!(650.00),  // التكلفة
        );
        let (debit, credit) = validate_double_entry(&lines).unwrap();
        assert_eq!(debit, dec!(1650.00));
        assert_eq!(credit, dec!(1650.00));

        // 4. توازن القيد المزدوج لسند القبض
        let rec_lines = build_receipt_journal_lines(
            LiquidityChannel::BankTransfer,
            dec!(500.00),
            "REC-TEST-1",
        );
        let (rd, rc) = validate_double_entry(&rec_lines).unwrap();
        assert_eq!(rd, dec!(500.00));
        assert_eq!(rc, dec!(500.00));

        // 5. رفض أي قيد غير متوازن (Debit != Credit)
        let unbalanced = vec![
            JournalLineSpec {
                account_code: "1010".to_string(),
                debit: dec!(100.00),
                credit: dec!(0),
                description: None,
            },
            JournalLineSpec {
                account_code: "4010".to_string(),
                debit: dec!(0),
                credit: dec!(90.00),
                description: None,
            },
        ];
        assert!(validate_double_entry(&unbalanced).is_err());
    }

    #[test]
    fn test_sales_and_purchase_returns_validation_and_double_entry() {
        use super::financial_validator::{
            build_purchase_return_journal_lines, build_sales_return_journal_lines,
            validate_double_entry, validate_return_quantity,
        };

        // 1. منع إرجاع كمية تتجاوز المتاح
        assert!(validate_return_quantity(dec!(2), dec!(1), dec!(3), "زيت 5W-30").is_ok());
        assert!(validate_return_quantity(dec!(3), dec!(1), dec!(3), "زيت 5W-30").is_err());
        assert!(validate_return_quantity(dec!(0), dec!(0), dec!(3), "زيت 5W-30").is_err());

        // 2. قيد مرتجع مبيعات (كاش + إعادة مخزون)
        let sret_lines =
            build_sales_return_journal_lines("SRET-1", "cash", dec!(700.00), dec!(500.00)).unwrap();
        let (sd, sc) = validate_double_entry(&sret_lines).unwrap();
        assert_eq!(sd, dec!(1200.00));
        assert_eq!(sc, dec!(1200.00));

        // 3. قيد مرتجع مشتريات (تخفيض حساب المورد)
        let pret_lines =
            build_purchase_return_journal_lines("PRET-1", "supplier_offset", dec!(1500.00))
                .unwrap();
        let (pd, pc) = validate_double_entry(&pret_lines).unwrap();
        assert_eq!(pd, dec!(1500.00));
        assert_eq!(pc, dec!(1500.00));
    }

    #[test]
    fn test_transport_damaged_purchase_credit_and_box_units() {
        use super::financial_validator::{
            build_damaged_inventory_journal_lines, build_purchase_credit_journal_lines,
            build_transport_expense_journal_lines, compute_box_deduction_units,
            validate_double_entry, LiquidityChannel,
        };

        // 1. البيع بالصندوق مقابل القطعة
        assert_eq!(
            compute_box_deduction_units(dec!(2), Some("box"), dec!(12)).unwrap(),
            dec!(24.000)
        );
        assert_eq!(
            compute_box_deduction_units(dec!(3), Some("piece"), dec!(12)).unwrap(),
            dec!(3.000)
        );

        // 2. قيد مصروف النقل النقدي
        let trn_lines = build_transport_expense_journal_lines(
            "TRN-1",
            LiquidityChannel::CashDrawer,
            dec!(250.00),
        )
        .unwrap();
        let (td, tc) = validate_double_entry(&trn_lines).unwrap();
        assert_eq!(td, dec!(250.00));
        assert_eq!(tc, dec!(250.00));

        // 3. قيد جرد التالف
        let dmg_lines =
            build_damaged_inventory_journal_lines("DMG-1", dec!(420.00)).unwrap();
        let (dd, dc) = validate_double_entry(&dmg_lines).unwrap();
        assert_eq!(dd, dec!(420.00));
        assert_eq!(dc, dec!(420.00));

        // 4. قيد فاتورة شراء آجلة مختلطة (نقدي + آجل)
        let pur_lines = build_purchase_credit_journal_lines(
            "PINV-1",
            dec!(1000.00),
            dec!(0),
            dec!(2500.00),
            dec!(3500.00),
        )
        .unwrap();
        let (pd, pc) = validate_double_entry(&pur_lines).unwrap();
        assert_eq!(pd, dec!(3500.00));
        assert_eq!(pc, dec!(3500.00));
    }
}
