use crate::db::{connect_sea_orm, ensure_accounting_schema_sea};
use crate::entities::daily_closings::{self, ShiftStatus};
use crate::entities::enums::{InvoiceStatus, StockMovementType, TreasuryTxType};
use crate::entities::{
    accounts, customers, damaged_inventory, invoice_payments, journal_entries, journal_lines,
    payment_methods, products, purchase_invoice_items, purchase_invoices, sales_invoice_items,
    sales_invoices, stock_movements, suppliers, transport_expenses, treasury_accounts,
    treasury_transactions, warehouse_stock, warehouses,
};
use crate::financial_validator::{
    build_damaged_inventory_journal_lines, build_purchase_credit_journal_lines,
    build_transport_expense_journal_lines, classify_payment_channel, parse_non_negative_decimal,
    parse_positive_decimal, validate_double_entry, JournalLineSpec, LiquidityChannel,
};
use chrono::{DateTime, FixedOffset, Local, NaiveDate, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTransportExpenseRequest {
    pub purchase_invoice_id: Option<i32>,
    pub daily_closing_id: Option<i32>,
    pub payment_method_code: String, // "cash" | "bank_transfer"
    pub amount: String,
    pub carrier_name: Option<String>,
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TransportExpenseDto {
    pub id: i32,
    pub expense_number: String,
    pub payment_method_code: String,
    pub amount: String,
    pub carrier_name: Option<String>,
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseCreditItemInput {
    pub product_id: i32,
    pub quantity: String,
    pub unit_cost: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseCreditInvoiceRequest {
    pub supplier_id: i32,
    pub warehouse_id: Option<i32>,
    pub paid_amount: Option<String>,
    pub payment_method_code: Option<String>, // "cash" | "bank_transfer"
    pub due_date: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub items: Vec<PurchaseCreditItemInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseCreditInvoiceResult {
    pub invoice_id: i32,
    pub invoice_number: String,
    pub status: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub journal_entry_id: i32,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordDamagedInventoryRequest {
    pub warehouse_id: Option<i32>,
    pub product_id: i32,
    pub quantity: String,
    pub reason: String,
    pub damaged_at: Option<String>,
    pub created_by_user_id: Option<i32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DamagedInventoryDto {
    pub id: i32,
    pub record_number: String,
    pub product_id: i32,
    pub product_name: String,
    pub quantity: String,
    pub unit_cost: String,
    pub total_loss: String,
    pub reason: String,
    pub damaged_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesArchiveFilter {
    pub search: Option<String>,
    pub status: Option<String>,         // "all" | "completed" | "partial" | "credit"
    pub payment_method: Option<String>, // "all" | "cash" | "bank_transfer" | "credit"
    pub from_date: Option<String>,
    pub to_date: Option<String>,
    pub page: Option<i64>,
    pub page_size: Option<i64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesArchiveRowDto {
    pub id: i32,
    pub invoice_number: String,
    pub customer_id: Option<i32>,
    pub customer_name: Option<String>,
    pub status: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub payment_summary: String,
    pub due_date: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesArchiveResponse {
    pub items: Vec<SalesArchiveRowDto>,
    pub total_count: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesInvoiceDetailItemDto {
    pub product_id: i32,
    pub product_name: String,
    pub quantity: String,
    pub unit_price: String,
    pub line_total: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesInvoiceDetailPaymentDto {
    pub payment_method_code: String,
    pub amount: String,
    pub reference_number: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalesInvoiceDetailsDto {
    pub id: i32,
    pub invoice_number: String,
    pub customer_id: Option<i32>,
    pub customer_name: Option<String>,
    pub status: String,
    pub subtotal: String,
    pub discount_amount: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub due_date: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub items: Vec<SalesInvoiceDetailItemDto>,
    pub payments: Vec<SalesInvoiceDetailPaymentDto>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationsLogsDto {
    pub transport_expenses: Vec<TransportExpenseDto>,
    pub damaged_records: Vec<DamagedInventoryDto>,
}

fn fmt_dec2(d: Decimal) -> String {
    format!("{:.2}", d.round_dp(2))
}

fn fmt_dec3(d: Decimal) -> String {
    format!("{:.3}", d.round_dp(3))
}

fn parse_optional_timestamptz(raw: Option<&str>) -> Option<DateTime<FixedOffset>> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(dt) = DateTime::parse_from_rfc3339(trimmed) {
        return Some(dt);
    }
    if let Ok(date) = NaiveDate::parse_from_str(trimmed, "%Y-%m-%d") {
        let naive = date.and_hms_opt(0, 0, 0)?;
        return Some(DateTime::<Utc>::from_naive_utc_and_offset(naive, Utc).fixed_offset());
    }
    None
}

/// ترحيل قيد محاسبي مزدوج متوازن عبر SeaORM (مشترك بين العمليات والمبيعات والمرتجعات)
pub(crate) async fn post_journal_entry_sea<C: ConnectionTrait>(
    tx: &C,
    entry_number: &str,
    reference_type: &str,
    reference_id: i32,
    daily_closing_id: Option<i32>,
    description: &str,
    created_by_user_id: Option<i32>,
    lines: &[JournalLineSpec],
) -> Result<i32, String> {
    let (total_debit, total_credit) = validate_double_entry(lines)?;
    let je = journal_entries::ActiveModel {
        entry_number: Set(entry_number.to_string()),
        reference_type: Set(reference_type.to_string()),
        reference_id: Set(Some(reference_id)),
        daily_closing_id: Set(daily_closing_id),
        description: Set(description.to_string()),
        total_debit: Set(total_debit),
        total_credit: Set(total_credit),
        created_by_user_id: Set(created_by_user_id),
        ..Default::default()
    }
    .insert(tx)
    .await
    .map_err(|e| format!("فشل إنشاء القيد المحاسبي: {}", e))?;

    for line in lines {
        let acc = accounts::Entity::find()
            .filter(accounts::Column::Code.eq(&line.account_code))
            .filter(accounts::Column::IsActive.eq(true))
            .one(tx)
            .await
            .map_err(|e| format!("خطأ في جلب الحساب {}: {}", line.account_code, e))?
            .ok_or_else(|| format!("الحساب '{}' غير موجود.", line.account_code))?;

        journal_lines::ActiveModel {
            journal_entry_id: Set(je.id),
            account_id: Set(acc.id),
            debit: Set(line.debit.round_dp(2)),
            credit: Set(line.credit.round_dp(2)),
            description: Set(line.description.clone()),
            ..Default::default()
        }
        .insert(tx)
        .await
        .map_err(|e| format!("فشل حفظ سطر القيد: {}", e))?;
    }

    Ok(je.id)
}

// ==========================================
// 1. مصروفات النقل (Transport Expenses — SeaORM)
// ==========================================

pub async fn create_transport_expense_db(
    req: CreateTransportExpenseRequest,
) -> Result<TransportExpenseDto, String> {
    let amount = parse_positive_decimal(&req.amount, "amount")?.round_dp(2);
    let channel = classify_payment_channel(&req.payment_method_code)?;
    if channel == LiquidityChannel::BankTransfer
        && req
            .reference_number
            .as_ref()
            .map(|r| r.trim().is_empty())
            .unwrap_or(true)
    {
        return Err("مصروف النقل بالتحويل البنكي يتطلب رقم مرجع.".to_string());
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة مصروف النقل: {}", e))?;

    // إذا كان الدفع كاش من الدرج، يجب ربطه باليومية المفتوحة
    let shift_id: Option<i32> = if let Some(id) = req.daily_closing_id {
        let dc = daily_closings::Entity::find_by_id(id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في فحص اليومية: {}", e))?
            .ok_or_else(|| "اليومية غير موجودة.".to_string())?;
        if dc.status != ShiftStatus::Open {
            return Err("اليومية مغلقة ولا يمكن تسجيل مصروف نقل عليها.".to_string());
        }
        Some(id)
    } else if channel == LiquidityChannel::CashDrawer {
        if let Some(dc) = daily_closings::Entity::find()
            .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
            .order_by_desc(daily_closings::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في فحص اليومية النشطة: {}", e))?
        {
            Some(dc.id)
        } else {
            let today = Local::now().format("%Y-%m-%d").to_string();
            let created = daily_closings::ActiveModel {
                business_date: Set(Some(today)),
                opening_cash_balance: Set(dec!(0.00)),
                status: Set(ShiftStatus::Open),
                ..Default::default()
            }
            .insert(&tx)
            .await
            .map_err(|e| format!("تعذر فتح اليومية تلقائياً لمصروف النقل: {}", e))?;
            Some(created.id)
        }
    } else {
        None
    };

    let pm = payment_methods::Entity::find()
        .filter(payment_methods::Column::Code.eq(&req.payment_method_code))
        .filter(payment_methods::Column::IsActive.eq(true))
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
        .ok_or_else(|| format!("طريقة الدفع '{}' غير متاحة.", req.payment_method_code))?;

    let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في جلب حساب الخزينة: {}", e))?
        .ok_or_else(|| "حساب الخزينة المرتبط بطريقة الدفع غير موجود.".to_string())?;

    let payment_method_id = pm.id;
    let treasury_account_id = ta.id;
    let new_bal = (ta.balance - amount).round_dp(2);

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let expense_number = format!("TRN-{}", now_ts);

    let inserted_exp = transport_expenses::ActiveModel {
        expense_number: Set(expense_number.clone()),
        daily_closing_id: Set(shift_id),
        purchase_invoice_id: Set(req.purchase_invoice_id),
        payment_method_id: Set(payment_method_id),
        treasury_account_id: Set(treasury_account_id),
        payment_method_code: Set(req.payment_method_code.clone()),
        amount: Set(amount),
        carrier_name: Set(req.carrier_name.clone()),
        reference_number: Set(req.reference_number.clone()),
        notes: Set(req.notes.clone()),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ مصروف النقل: {}", e))?;

    let mut active_ta: treasury_accounts::ActiveModel = ta.into();
    active_ta.balance = Set(new_bal);
    active_ta.updated_at = Set(Local::now().naive_local());
    active_ta
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

    treasury_transactions::ActiveModel {
        treasury_account_id: Set(treasury_account_id),
        payment_method_id: Set(Some(payment_method_id)),
        daily_closing_id: Set(shift_id),
        tx_type: Set(TreasuryTxType::Outflow),
        category: Set("transport_expense".to_string()),
        amount: Set(amount),
        balance_after: Set(new_bal),
        reference_type: Set(Some("transport_expense".to_string())),
        reference_id: Set(Some(inserted_exp.id)),
        external_ref_number: Set(req.reference_number.clone()),
        description: Set(Some(format!(
            "مصروف نقل {} ({})",
            expense_number,
            req.carrier_name.as_deref().unwrap_or("شحن")
        ))),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل تسجيل حركة الخزينة لمصروف النقل: {}", e))?;

    let je_lines = build_transport_expense_journal_lines(&expense_number, channel, amount)?;
    post_journal_entry_sea(
        &tx,
        &format!("JE-TRN-{}", now_ts),
        "transport_expense",
        inserted_exp.id,
        shift_id,
        &format!("قيد مصروف نقل {}", expense_number),
        req.created_by_user_id,
        &je_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد مصروف النقل: {}", e))?;

    Ok(TransportExpenseDto {
        id: inserted_exp.id,
        expense_number,
        payment_method_code: req.payment_method_code,
        amount: fmt_dec2(amount),
        carrier_name: req.carrier_name,
        reference_number: req.reference_number,
        notes: req.notes,
        created_at: inserted_exp.created_at.to_rfc3339(),
    })
}

// ==========================================
// 2. فواتير الشراء الآجلة (Purchase Credit Invoices — SeaORM)
// ==========================================

pub async fn create_purchase_credit_invoice_db(
    req: CreatePurchaseCreditInvoiceRequest,
) -> Result<CreatePurchaseCreditInvoiceResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن إنشاء فاتورة شراء بدون أصناف.".to_string());
    }

    let paid_amount = match req.paid_amount.as_deref() {
        Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "paidAmount")?.round_dp(2),
        _ => dec!(0),
    };

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة فاتورة الشراء: {}", e))?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
            .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?
            .id,
    };

    let mut total_amount = dec!(0);
    struct ResolvedPurItem {
        product_id: i32,
        quantity: Decimal,
        unit_cost: Decimal,
        line_total: Decimal,
    }
    let mut resolved = Vec::new();
    for item in &req.items {
        let qty = parse_positive_decimal(&item.quantity, "item.quantity")?.round_dp(3);
        let cost = parse_positive_decimal(&item.unit_cost, "item.unitCost")?.round_dp(2);
        let line_total = (qty * cost).round_dp(2);
        total_amount += line_total;
        resolved.push(ResolvedPurItem {
            product_id: item.product_id,
            quantity: qty,
            unit_cost: cost,
            line_total,
        });
    }
    let total_amount = total_amount.round_dp(2);
    if paid_amount > total_amount {
        return Err("المبلغ المدفوع يتجاوز إجمالي فاتورة الشراء.".to_string());
    }
    let remaining_amount = (total_amount - paid_amount).round_dp(2);
    let status_enum = if remaining_amount == dec!(0) {
        InvoiceStatus::Completed
    } else if paid_amount > dec!(0) {
        InvoiceStatus::Partial
    } else {
        InvoiceStatus::Credit
    };
    let status_str = status_enum.as_str().to_string();

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let invoice_number = format!("PINV-{}", now_ts);
    let parsed_due_date = parse_optional_timestamptz(req.due_date.as_deref());

    let inserted_inv = purchase_invoices::ActiveModel {
        invoice_number: Set(invoice_number.clone()),
        supplier_id: Set(Some(req.supplier_id)),
        warehouse_id: Set(warehouse_id),
        created_by_user_id: Set(req.created_by_user_id),
        status: Set(status_enum),
        total_amount: Set(total_amount),
        paid_amount: Set(paid_amount),
        remaining_amount: Set(remaining_amount),
        due_date: Set(parsed_due_date),
        notes: Set(req.notes.clone()),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ فاتورة الشراء: {}", e))?;

    let invoice_id = inserted_inv.id;
    let now_naive = Local::now().naive_local();

    for item in &resolved {
        purchase_invoice_items::ActiveModel {
            purchase_invoice_id: Set(invoice_id),
            product_id: Set(item.product_id),
            quantity: Set(item.quantity),
            unit_cost: Set(item.unit_cost),
            line_total: Set(item.line_total),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ بند فاتورة الشراء: {}", e))?;

        let existing_stock = warehouse_stock::Entity::find()
            .filter(warehouse_stock::Column::WarehouseId.eq(warehouse_id))
            .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?;

        let new_qty = match existing_stock {
            Some(st) => {
                let upd = (st.quantity + item.quantity).round_dp(3);
                let mut active: warehouse_stock::ActiveModel = st.into();
                active.quantity = Set(upd);
                active.updated_at = Set(now_naive);
                active
                    .update(&tx)
                    .await
                    .map_err(|e| format!("فشل تحديث المخزون: {}", e))?;
                upd
            }
            None => {
                warehouse_stock::ActiveModel {
                    warehouse_id: Set(warehouse_id),
                    product_id: Set(item.product_id),
                    quantity: Set(item.quantity),
                    updated_at: Set(now_naive),
                    ..Default::default()
                }
                .insert(&tx)
                .await
                .map_err(|e| format!("فشل إنشاء رصيد مخزون: {}", e))?;
                item.quantity
            }
        };

        stock_movements::ActiveModel {
            warehouse_id: Set(warehouse_id),
            product_id: Set(item.product_id),
            movement_type: Set(StockMovementType::Purchase),
            quantity_change: Set(item.quantity),
            quantity_after: Set(new_qty),
            reference_type: Set(Some("purchase_invoice".to_string())),
            reference_id: Set(Some(invoice_id)),
            notes: Set(Some(format!("توريد فاتورة {}", invoice_number))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if remaining_amount > dec!(0) {
        let sup = suppliers::Entity::find_by_id(req.supplier_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة رصيد المورد: {}", e))?
            .ok_or_else(|| "المورد غير موجود.".to_string())?;
        let new_bal = (sup.current_balance + remaining_amount).round_dp(2);
        let mut active_sup: suppliers::ActiveModel = sup.into();
        active_sup.current_balance = Set(new_bal);
        active_sup
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
    }

    let mut cash_paid = dec!(0);
    let mut bank_paid = dec!(0);
    if paid_amount > dec!(0) {
        let method = req.payment_method_code.as_deref().unwrap_or("cash");
        if method == "bank_transfer" {
            bank_paid = paid_amount;
        } else {
            cash_paid = paid_amount;
        }
        let pm = payment_methods::Entity::find()
            .filter(payment_methods::Column::Code.eq(method))
            .filter(payment_methods::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير مفعلة.", method))?;

        let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب الخزينة: {}", e))?
            .ok_or_else(|| "حساب الخزينة غير موجود.".to_string())?;

        let upd = (ta.balance - paid_amount).round_dp(2);
        let ta_id = ta.id;
        let mut active_ta: treasury_accounts::ActiveModel = ta.into();
        active_ta.balance = Set(upd);
        active_ta.updated_at = Set(now_naive);
        active_ta
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث الخزينة: {}", e))?;

        treasury_transactions::ActiveModel {
            treasury_account_id: Set(ta_id),
            payment_method_id: Set(Some(pm.id)),
            tx_type: Set(TreasuryTxType::Outflow),
            category: Set("purchase".to_string()),
            amount: Set(paid_amount),
            balance_after: Set(upd),
            reference_type: Set(Some("purchase_invoice".to_string())),
            reference_id: Set(Some(invoice_id)),
            description: Set(Some(format!("سداد فاتورة شراء {}", invoice_number))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة: {}", e))?;
    }

    let je_lines = build_purchase_credit_journal_lines(
        &invoice_number,
        cash_paid,
        bank_paid,
        remaining_amount,
        total_amount,
    )?;
    let journal_entry_id = post_journal_entry_sea(
        &tx,
        &format!("JE-PINV-{}", now_ts),
        "purchase_invoice",
        invoice_id,
        None,
        &format!("قيد فاتورة شراء {}", invoice_number),
        req.created_by_user_id,
        &je_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد فاتورة الشراء: {}", e))?;

    Ok(CreatePurchaseCreditInvoiceResult {
        invoice_id,
        invoice_number,
        status: status_str,
        total_amount: fmt_dec2(total_amount),
        paid_amount: fmt_dec2(paid_amount),
        remaining_amount: fmt_dec2(remaining_amount),
        journal_entry_id,
    })
}

// ==========================================
// 3. جرد التالف (Damaged Inventory — SeaORM)
// ==========================================

pub async fn record_damaged_inventory_db(
    req: RecordDamagedInventoryRequest,
) -> Result<DamagedInventoryDto, String> {
    let quantity = parse_positive_decimal(&req.quantity, "quantity")?.round_dp(3);
    if req.reason.trim().is_empty() {
        return Err("يرجى إدخال سبب التلف.".to_string());
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة جرد التالف: {}", e))?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
            .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?
            .id,
    };

    let prod = products::Entity::find_by_id(req.product_id)
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
        .ok_or_else(|| "الصنف غير موجود.".to_string())?;
    let product_name = prod.name;
    let unit_cost = prod.cost_price;
    let total_loss = (quantity * unit_cost).round_dp(2);

    let stock = warehouse_stock::Entity::find()
        .filter(warehouse_stock::Column::WarehouseId.eq(warehouse_id))
        .filter(warehouse_stock::Column::ProductId.eq(req.product_id))
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في فحص المخزون: {}", e))?
        .ok_or_else(|| format!("لا يوجد رصيد مخزني للصنف '{}'.", product_name))?;

    let cur_qty = stock.quantity;
    let new_qty = (cur_qty - quantity).round_dp(3);
    if new_qty < dec!(0) {
        return Err(format!(
            "الكمية التالفة ({}) أكبر من الرصيد المتاح ({}) للصنف '{}'.",
            quantity, cur_qty, product_name
        ));
    }

    let mut active_stock: warehouse_stock::ActiveModel = stock.into();
    active_stock.quantity = Set(new_qty);
    active_stock.updated_at = Set(Local::now().naive_local());
    active_stock
        .update(&tx)
        .await
        .map_err(|e| format!("فشل خصم التالف من المخزون: {}", e))?;

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let record_number = format!("DMG-{}", now_ts);
    let damaged_at_val =
        parse_optional_timestamptz(req.damaged_at.as_deref()).unwrap_or_else(|| Utc::now().fixed_offset());

    let inserted_dmg = damaged_inventory::ActiveModel {
        record_number: Set(record_number.clone()),
        warehouse_id: Set(warehouse_id),
        product_id: Set(req.product_id),
        quantity: Set(quantity),
        unit_cost: Set(unit_cost),
        total_loss: Set(total_loss),
        reason: Set(req.reason.trim().to_string()),
        damaged_at: Set(damaged_at_val),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ سجل التالف: {}", e))?;

    stock_movements::ActiveModel {
        warehouse_id: Set(warehouse_id),
        product_id: Set(req.product_id),
        movement_type: Set(StockMovementType::Damaged),
        quantity_change: Set(-quantity),
        quantity_after: Set(new_qty),
        reference_type: Set(Some("damaged_inventory".to_string())),
        reference_id: Set(Some(inserted_dmg.id)),
        notes: Set(Some(format!(
            "تالف مخزني {}: {}",
            record_number,
            req.reason.trim()
        ))),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل تسجيل حركة المخزون للتالف: {}", e))?;

    if total_loss > dec!(0) {
        let je_lines = build_damaged_inventory_journal_lines(&record_number, total_loss)?;
        post_journal_entry_sea(
            &tx,
            &format!("JE-DMG-{}", now_ts),
            "damaged_inventory",
            inserted_dmg.id,
            None,
            &format!("قيد إعدام تالف مخزني {} - {}", record_number, product_name),
            req.created_by_user_id,
            &je_lines,
        )
        .await?;
    }

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد جرد التالف: {}", e))?;

    Ok(DamagedInventoryDto {
        id: inserted_dmg.id,
        record_number,
        product_id: req.product_id,
        product_name,
        quantity: fmt_dec3(quantity),
        unit_cost: fmt_dec2(unit_cost),
        total_loss: fmt_dec2(total_loss),
        reason: req.reason,
        damaged_at: inserted_dmg.damaged_at.to_rfc3339(),
    })
}

// ==========================================
// 4. أرشيف فواتير البيع وتفاصيلها (Sales Invoices Archive — SeaORM)
// ==========================================

pub async fn get_sales_invoices_archive_db(
    filter: SalesArchiveFilter,
) -> Result<SalesArchiveResponse, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let page = filter.page.unwrap_or(1).max(1);
    let page_size = filter.page_size.unwrap_or(10).clamp(1, 100);
    let search_lower = filter
        .search
        .as_deref()
        .map(|s| s.trim().to_lowercase())
        .unwrap_or_default();
    let status = filter.status.unwrap_or_else(|| "all".to_string());
    let payment_method = filter.payment_method.unwrap_or_else(|| "all".to_string());
    let from_date = filter.from_date.unwrap_or_default().trim().to_string();
    let to_date = filter.to_date.unwrap_or_default().trim().to_string();

    let all_invoices = sales_invoices::Entity::find()
        .order_by_desc(sales_invoices::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب أرشيف فواتير البيع: {}", e))?;

    let cust_map: HashMap<i32, String> = customers::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|c| (c.id, c.name))
        .collect();

    let pm_code_map: HashMap<i32, String> = payment_methods::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|pm| (pm.id, pm.code))
        .collect();

    let all_payments = invoice_payments::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default();
    let mut inv_pm_codes: HashMap<i32, BTreeSet<String>> = HashMap::new();
    for p in all_payments {
        if let Some(code) = pm_code_map.get(&p.payment_method_id) {
            inv_pm_codes
                .entry(p.sales_invoice_id)
                .or_default()
                .insert(code.clone());
        }
    }

    let mut matched: Vec<SalesArchiveRowDto> = Vec::new();
    for si in all_invoices {
        let cust_name = si.customer_id.and_then(|cid| cust_map.get(&cid).cloned());
        if !search_lower.is_empty() {
            let inv_matches = si.invoice_number.to_lowercase().contains(&search_lower);
            let cust_matches = cust_name
                .as_deref()
                .map(|n| n.to_lowercase().contains(&search_lower))
                .unwrap_or(false);
            if !inv_matches && !cust_matches {
                continue;
            }
        }
        if status != "all" && si.status.as_str() != status {
            continue;
        }
        let inv_date = si.created_at.format("%Y-%m-%d").to_string();
        if !from_date.is_empty() && inv_date < from_date {
            continue;
        }
        if !to_date.is_empty() && inv_date > to_date {
            continue;
        }

        let codes_set = inv_pm_codes.get(&si.id);
        if payment_method != "all" {
            if payment_method == "credit" {
                if si.remaining_amount <= dec!(0) {
                    continue;
                }
            } else {
                let has_code = codes_set.map(|s| s.contains(&payment_method)).unwrap_or(false);
                if !has_code {
                    continue;
                }
            }
        }

        let payment_summary = match codes_set {
            Some(s) if !s.is_empty() => s.iter().cloned().collect::<Vec<_>>().join(" + "),
            _ => "credit".to_string(),
        };

        matched.push(SalesArchiveRowDto {
            id: si.id,
            invoice_number: si.invoice_number,
            customer_id: si.customer_id,
            customer_name: cust_name,
            status: si.status.as_str().to_string(),
            total_amount: fmt_dec2(si.total_amount),
            paid_amount: fmt_dec2(si.paid_amount),
            remaining_amount: fmt_dec2(si.remaining_amount),
            payment_summary,
            due_date: si.due_date.map(|dt| dt.to_rfc3339()),
            created_at: si.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
        });
    }

    let total_count = matched.len() as i64;
    let start = ((page - 1) * page_size) as usize;
    let items = matched
        .into_iter()
        .skip(start)
        .take(page_size as usize)
        .collect();

    Ok(SalesArchiveResponse {
        items,
        total_count,
        page,
        page_size,
    })
}

pub async fn get_sales_invoice_details_db(
    invoice_id: i32,
) -> Result<SalesInvoiceDetailsDto, String> {
    let db = connect_sea_orm().await?;
    let header = sales_invoices::Entity::find_by_id(invoice_id)
        .one(&db)
        .await
        .map_err(|e| format!("خطأ في قراءة الفاتورة: {}", e))?
        .ok_or_else(|| "الفاتورة غير موجودة.".to_string())?;

    let customer_name = match header.customer_id {
        Some(cid) => customers::Entity::find_by_id(cid)
            .one(&db)
            .await
            .ok()
            .flatten()
            .map(|c| c.name),
        None => None,
    };

    let item_models = sales_invoice_items::Entity::find()
        .filter(sales_invoice_items::Column::InvoiceId.eq(invoice_id))
        .all(&db)
        .await
        .map_err(|e| format!("خطأ في قراءة بنود الفاتورة: {}", e))?;

    let prod_ids: Vec<i32> = item_models.iter().map(|i| i.product_id).collect();
    let prod_map: HashMap<i32, (String, bool)> = if prod_ids.is_empty() {
        HashMap::new()
    } else {
        products::Entity::find()
            .filter(products::Column::Id.is_in(prod_ids))
            .all(&db)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|p| (p.id, (p.name, p.is_active)))
            .collect()
    };

    let pay_models = invoice_payments::Entity::find()
        .filter(invoice_payments::Column::SalesInvoiceId.eq(invoice_id))
        .all(&db)
        .await
        .map_err(|e| format!("خطأ في قراءة مدفوعات الفاتورة: {}", e))?;

    let pm_map: HashMap<i32, String> = payment_methods::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|pm| (pm.id, pm.code))
        .collect();

    Ok(SalesInvoiceDetailsDto {
        id: header.id,
        invoice_number: header.invoice_number,
        customer_id: header.customer_id,
        customer_name,
        status: header.status.as_str().to_string(),
        subtotal: fmt_dec2(header.subtotal),
        discount_amount: fmt_dec2(header.discount_amount),
        total_amount: fmt_dec2(header.total_amount),
        paid_amount: fmt_dec2(header.paid_amount),
        remaining_amount: fmt_dec2(header.remaining_amount),
        due_date: header.due_date.map(|dt| dt.to_rfc3339()),
        notes: header.notes,
        created_at: header.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
        items: item_models
            .into_iter()
            .map(|it| {
                let pname = prod_map
                    .get(&it.product_id)
                    .map(|(n, active)| {
                        if *active {
                            n.clone()
                        } else {
                            format!("{} (مؤرشف)", n)
                        }
                    })
                    .unwrap_or_else(|| "صنف".to_string());
                SalesInvoiceDetailItemDto {
                    product_id: it.product_id,
                    product_name: pname,
                    quantity: fmt_dec3(it.quantity),
                    unit_price: fmt_dec2(it.unit_price),
                    line_total: fmt_dec2(it.line_total),
                }
            })
            .collect(),
        payments: pay_models
            .into_iter()
            .map(|p| SalesInvoiceDetailPaymentDto {
                payment_method_code: pm_map
                    .get(&p.payment_method_id)
                    .cloned()
                    .unwrap_or_else(|| "cash".to_string()),
                amount: fmt_dec2(p.amount),
                reference_number: p.reference_number,
            })
            .collect(),
    })
}

pub async fn get_operations_logs_db() -> Result<OperationsLogsDto, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let trn_models = transport_expenses::Entity::find()
        .order_by_desc(transport_expenses::Column::Id)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب مصروفات النقل: {}", e))?;

    let dmg_models = damaged_inventory::Entity::find()
        .order_by_desc(damaged_inventory::Column::Id)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب سجل التالف: {}", e))?;

    let dmg_prod_ids: Vec<i32> = dmg_models.iter().map(|d| d.product_id).collect();
    let prod_map: HashMap<i32, (String, bool)> = if dmg_prod_ids.is_empty() {
        HashMap::new()
    } else {
        products::Entity::find()
            .filter(products::Column::Id.is_in(dmg_prod_ids))
            .all(&db)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|p| (p.id, (p.name, p.is_active)))
            .collect()
    };

    Ok(OperationsLogsDto {
        transport_expenses: trn_models
            .into_iter()
            .map(|t| TransportExpenseDto {
                id: t.id,
                expense_number: t.expense_number,
                payment_method_code: t.payment_method_code,
                amount: fmt_dec2(t.amount),
                carrier_name: t.carrier_name,
                reference_number: t.reference_number,
                notes: t.notes,
                created_at: t.created_at.to_rfc3339(),
            })
            .collect(),
        damaged_records: dmg_models
            .into_iter()
            .map(|d| {
                let pname = prod_map
                    .get(&d.product_id)
                    .map(|(n, active)| {
                        if *active {
                            n.clone()
                        } else {
                            format!("{} (مؤرشف)", n)
                        }
                    })
                    .unwrap_or_else(|| "صنف".to_string());
                DamagedInventoryDto {
                    id: d.id,
                    record_number: d.record_number,
                    product_id: d.product_id,
                    product_name: pname,
                    quantity: fmt_dec3(d.quantity),
                    unit_cost: fmt_dec2(d.unit_cost),
                    total_loss: fmt_dec2(d.total_loss),
                    reason: d.reason,
                    damaged_at: d.damaged_at.to_rfc3339(),
                }
            })
            .collect(),
    })
}
