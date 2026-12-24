use crate::commands::daily_closing::daily_closing_has_activity;
use crate::commands::operations::post_journal_entry_sea;
use crate::db::{connect_sea_orm, ensure_accounting_schema_sea};
use crate::entities::daily_closings::{self, ShiftStatus};
use crate::entities::enums::{InvoiceStatus, ProductType, StockMovementType, TreasuryTxType};
use crate::entities::{
    categories, customer_receipts, customers, invoice_payments, payment_methods, products,
    sales_invoice_items, sales_invoices, stock_movements, treasury_accounts, treasury_transactions,
    warehouse_stock, warehouses,
};
use crate::financial_validator::{
    build_receipt_journal_lines, build_sales_journal_lines, classify_payment_channel,
    compute_box_deduction_units, parse_non_negative_decimal, parse_positive_decimal,
    split_payments_by_channel, validate_credit_limit, LiquidityChannel,
};
use chrono::{DateTime, FixedOffset, Local, NaiveDate, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseBackend, EntityTrait, FromQueryResult,
    QueryFilter, QueryOrder, Set, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

// ==========================================
// نماذج الإدخال والإخراج (DTOs)
// ==========================================

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaleItemInput {
    pub product_id: i32,
    pub quantity: String,
    pub unit_price: String,
    pub discount: Option<String>,
    pub sale_unit: Option<String>, // "piece" | "box"
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SalePaymentInput {
    pub payment_method_code: String, // "cash" | "bank_transfer" | "card"
    pub amount: String,
    pub reference_number: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSalesInvoiceRequest {
    pub customer_id: Option<i32>,
    pub warehouse_id: Option<i32>,
    pub daily_closing_id: Option<i32>,
    pub created_by_user_id: Option<i32>,
    pub discount_amount: Option<String>,
    pub tax_amount: Option<String>,
    pub due_date: Option<String>,
    pub notes: Option<String>,
    pub items: Vec<SaleItemInput>,
    pub payments: Vec<SalePaymentInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSalesInvoiceResult {
    pub invoice_id: i32,
    pub invoice_number: String,
    pub daily_closing_id: i32,
    pub journal_entry_id: i32,
    pub journal_entry_number: String,
    pub status: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub cash_paid: String,
    pub bank_transfer_paid: String,
    pub card_paid: String,
    pub remaining_credit: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomerReceiptRequest {
    pub customer_id: i32,
    pub payment_method_code: String, // "cash" | "bank_transfer"
    pub amount: String,
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub daily_closing_id: Option<i32>,
    pub created_by_user_id: Option<i32>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomerReceiptResult {
    pub receipt_id: i32,
    pub receipt_number: String,
    pub customer_id: i32,
    pub daily_closing_id: i32,
    pub journal_entry_id: i32,
    pub amount: String,
    pub new_customer_debt: String,
    pub payment_method_code: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerDebtDto {
    pub id: i32,
    pub name: String,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub vehicle_info: Option<String>,
    pub credit_limit: String,
    pub current_debt: String,
    pub available_credit: String,
    pub notes: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCustomerRequest {
    pub name: String,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub vehicle_info: Option<String>,
    pub credit_limit: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCustomerRequest {
    pub id: i32,
    pub name: String,
    pub phone: Option<String>,
    pub address: Option<String>,
    pub vehicle_info: Option<String>,
    pub credit_limit: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomerStatementEntryDto {
    pub entry_type: String, // "invoice" | "receipt"
    pub reference_number: String,
    pub created_at: String,
    pub debit: String,  // زيادة المديونية (فاتورة آجلة)
    pub credit: String, // تخفيض المديونية (سند قبض)
    pub payment_method: Option<String>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosCategoryDto {
    pub id: i32,
    pub name: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosProductDto {
    pub id: i32,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub product_type: String,
    pub category_id: Option<i32>,
    pub category_name: Option<String>,
    pub unit: String,
    pub cost_price: String,
    pub selling_price: String,
    pub units_per_box: String,
    pub box_selling_price: Option<String>,
    pub min_stock_alert: String,
    pub stock_quantity: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenShiftDto {
    pub id: i32,
    pub business_date: String,
    pub opening_cash_balance: String,
    pub status: String,
    pub opened_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PosBootstrapData {
    pub open_shift: Option<OpenShiftDto>,
    pub products: Vec<PosProductDto>,
    pub categories: Vec<PosCategoryDto>,
    pub customers: Vec<CustomerDebtDto>,
    pub default_warehouse_id: i32,
    pub next_invoice_number: String,
}

#[derive(Debug, FromQueryResult)]
struct SeqNextValRow {
    next_val: i64,
}

#[derive(Debug, FromQueryResult)]
struct SeqPreviewRow {
    last_value: i64,
    is_called: bool,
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

// ==========================================
// دوال مساعدة داخلية للمعاملات (SeaORM ACID Helpers)
// ==========================================

/// حماية اليومية (كل يوم بيومه): تفتح يومية تلقائياً لليوم الحالي وتمنع التداخل مع يوم سابق غير مغلق
async fn require_open_shift_sales_sea<C: ConnectionTrait>(
    tx: &C,
    requested_shift_id: Option<i32>,
) -> Result<i32, String> {
    let today = Local::now().format("%Y-%m-%d").to_string();

    if let Some(shift_id) = requested_shift_id {
        let dc = daily_closings::Entity::find_by_id(shift_id)
            .one(tx)
            .await
            .map_err(|e| format!("خطأ في التحقق من حالة اليومية: {}", e))?
            .ok_or_else(|| format!("لم يتم العثور على اليومية رقم {}", shift_id))?;

        let bdate = dc
            .business_date
            .clone()
            .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
        if dc.status != ShiftStatus::Open {
            return Err(format!(
                "اليومية رقم {} مغلقة بالفعل ولا يمكن تسجيل أي مبيعات أو سندات عليها.",
                shift_id
            ));
        }
        if bdate != today {
            if !daily_closing_has_activity(tx, shift_id).await {
                let mut active: daily_closings::ActiveModel = dc.into();
                active.business_date = Set(Some(today));
                active.opened_at = Set(Local::now().naive_local());
                let _ = active.update(tx).await;
                return Ok(shift_id);
            }
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق وترحيل يومية {} أولاً قبل بدء عمليات اليوم ({}).",
                bdate, bdate, today
            ));
        }
        Ok(shift_id)
    } else if let Some(dc) = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .order_by_desc(daily_closings::Column::Id)
        .one(tx)
        .await
        .map_err(|e| format!("خطأ في البحث عن اليومية النشطة: {}", e))?
    {
        let dc_id = dc.id;
        let bdate = dc
            .business_date
            .clone()
            .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
        if bdate != today {
            if !daily_closing_has_activity(tx, dc_id).await {
                let mut active: daily_closings::ActiveModel = dc.into();
                active.business_date = Set(Some(today));
                active.opened_at = Set(Local::now().naive_local());
                let _ = active.update(tx).await;
                return Ok(dc_id);
            }
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق وترحيل يومية {} أولاً قبل بدء عمليات اليوم ({}).",
                bdate, bdate, today
            ));
        }
        Ok(dc_id)
    } else {
        let last_closed_balance = daily_closings::Entity::find()
            .filter(daily_closings::Column::Status.eq(ShiftStatus::Closed))
            .order_by_desc(daily_closings::Column::Id)
            .one(tx)
            .await
            .ok()
            .flatten()
            .map(|dc| dc.actual_cash_counted.unwrap_or(dc.expected_cash_total))
            .unwrap_or(dec!(0));

        let created = daily_closings::ActiveModel {
            business_date: Set(Some(today.clone())),
            opening_cash_balance: Set(last_closed_balance),
            status: Set(ShiftStatus::Open),
            ..Default::default()
        }
        .insert(tx)
        .await
        .map_err(|e| format!("تعذر فتح يومية اليوم ({}) تلقائياً: {}", today, e))?;
        Ok(created.id)
    }
}

// ==========================================
// 1. إنشاء فاتورة مبيعات متكاملة (SeaORM ACID)
// ==========================================

pub async fn create_sales_invoice_db(
    req: CreateSalesInvoiceRequest,
) -> Result<CreateSalesInvoiceResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن اعتماد فاتورة مبيعات فارغة بدون أصناف.".to_string());
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let mut parsed_payments: Vec<(String, Decimal, Option<String>)> = Vec::new();
    for p in &req.payments {
        let amt = parse_positive_decimal(&p.amount, "payment.amount")?;
        parsed_payments.push((
            p.payment_method_code.clone(),
            amt,
            p.reference_number.clone(),
        ));
    }
    let liquidity = split_payments_by_channel(&parsed_payments)?;

    let discount_amount = match req.discount_amount.as_deref() {
        Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "discountAmount")?,
        _ => dec!(0),
    };
    let tax_amount = match req.tax_amount.as_deref() {
        Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "taxAmount")?,
        _ => dec!(0),
    };

    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة قاعدة البيانات: {}", e))?;

    // 1. حماية اليومية
    let shift_id = require_open_shift_sales_sea(&tx, req.daily_closing_id).await?;

    // 2. تحديد المخزن
    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب المخزن الافتراضي: {}", e))?
            .ok_or_else(|| "لا يوجد مخزن مفعّل في النظام.".to_string())?
            .id,
    };

    // 3. حساب بنود الفاتورة والتحقق من الكميات والتكلفة
    struct ResolvedItem {
        product_id: i32,
        product_name: String,
        product_type: ProductType,
        quantity: Decimal,
        stock_deduction_qty: Decimal,
        unit_cost: Decimal,
        unit_price: Decimal,
        discount: Decimal,
        line_total: Decimal,
    }

    let mut resolved_items = Vec::new();
    let mut subtotal = dec!(0);
    let mut total_cost = dec!(0);

    for item in &req.items {
        let qty = parse_positive_decimal(&item.quantity, "item.quantity")?;
        let unit_price = parse_positive_decimal(&item.unit_price, "item.unitPrice")?;
        let line_discount = match item.discount.as_deref() {
            Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "item.discount")?,
            _ => dec!(0),
        };

        let prod = products::Entity::find()
            .filter(products::Column::Id.eq(item.product_id))
            .filter(products::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة بيانات الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود أو غير نشط.", item.product_id))?;

        let stock_deduction_qty =
            compute_box_deduction_units(qty, item.sale_unit.as_deref(), prod.units_per_box)?;

        let line_total = ((qty * unit_price) - line_discount).round_dp(2);
        if line_total <= dec!(0) {
            return Err(format!(
                "صافي قيمة الصنف '{}' يجب أن يكون أكبر من الصفر.",
                prod.name
            ));
        }

        subtotal += line_total;
        total_cost += (stock_deduction_qty * prod.cost_price).round_dp(2);

        resolved_items.push(ResolvedItem {
            product_id: item.product_id,
            product_name: prod.name,
            product_type: prod.product_type,
            quantity: qty,
            stock_deduction_qty,
            unit_cost: prod.cost_price,
            unit_price,
            discount: line_discount,
            line_total,
        });
    }

    let subtotal = subtotal.round_dp(2);
    let total_amount = (subtotal - discount_amount + tax_amount).round_dp(2);
    if total_amount <= dec!(0) {
        return Err("إجمالي الفاتورة النهائي يجب أن يكون أكبر من الصفر.".to_string());
    }

    if liquidity.total_paid > total_amount {
        return Err(format!(
            "إجمالي المبالغ المدفوعة ({}) يتجاوز صافي قيمة الفاتورة ({}).",
            liquidity.total_paid, total_amount
        ));
    }

    let remaining_credit = (total_amount - liquidity.total_paid).round_dp(2);
    let status_enum = if remaining_credit == dec!(0) {
        InvoiceStatus::Completed
    } else if liquidity.total_paid > dec!(0) {
        InvoiceStatus::Partial
    } else {
        InvoiceStatus::Credit
    };
    let status_str = status_enum.as_str().to_string();

    // 4. فحص حد الائتمان للعميل إذا وُجد جزء آجل
    if remaining_credit > dec!(0) {
        let customer_id = req.customer_id.ok_or_else(|| {
            "يجب اختيار العميل لإتمام البيع الآجل أو الدفع الجزئي.".to_string()
        })?;

        let cust = customers::Entity::find()
            .filter(customers::Column::Id.eq(customer_id))
            .filter(customers::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة بيانات العميل: {}", e))?
            .ok_or_else(|| format!("العميل رقم {} غير موجود أو غير نشط.", customer_id))?;

        let new_debt = validate_credit_limit(cust.current_debt, remaining_credit, cust.credit_limit)?;
        let mut active_cust: customers::ActiveModel = cust.into();
        active_cust.current_debt = Set(new_debt);
        active_cust
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث مديونية العميل: {}", e))?;
    }

    // 5. إنشاء سجل الفاتورة برقم تسلسلي تلقائي آمن
    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let seq_row = SeqNextValRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT nextval('sales_invoice_seq')::bigint AS next_val",
        [],
    ))
    .one(&tx)
    .await
    .map_err(|e| format!("فشل توليد رقم الفاتورة التسلسلي: {}", e))?
    .ok_or_else(|| "فشل توليد رقم الفاتورة التسلسلي.".to_string())?;
    let invoice_number = format!("INV-{:04}", seq_row.next_val);

    let inserted_inv = sales_invoices::ActiveModel {
        invoice_number: Set(invoice_number.clone()),
        customer_id: Set(req.customer_id),
        warehouse_id: Set(warehouse_id),
        daily_closing_id: Set(Some(shift_id)),
        created_by_user_id: Set(req.created_by_user_id),
        status: Set(status_enum),
        subtotal: Set(subtotal),
        discount_amount: Set(discount_amount),
        tax_amount: Set(tax_amount),
        total_amount: Set(total_amount),
        paid_amount: Set(liquidity.total_paid),
        remaining_amount: Set(remaining_credit),
        due_date: Set(parse_optional_timestamptz(req.due_date.as_deref())),
        notes: Set(req.notes.clone()),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ فاتورة المبيعات: {}", e))?;

    let invoice_id = inserted_inv.id;
    let now_naive = Local::now().naive_local();

    // 6. إدراج بنود الفاتورة وخصم المخزون وتسجيل حركات المخزون
    for item in &resolved_items {
        sales_invoice_items::ActiveModel {
            invoice_id: Set(invoice_id),
            product_id: Set(item.product_id),
            quantity: Set(item.quantity),
            unit_cost: Set(item.unit_cost),
            unit_price: Set(item.unit_price),
            discount: Set(item.discount),
            line_total: Set(item.line_total),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ بند الفاتورة: {}", e))?;

        if item.product_type != ProductType::Service {
            let stock = warehouse_stock::Entity::find()
                .filter(warehouse_stock::Column::WarehouseId.eq(warehouse_id))
                .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
                .one(&tx)
                .await
                .map_err(|e| format!("خطأ في فحص رصيد المخزون: {}", e))?
                .ok_or_else(|| {
                    format!(
                        "لا يوجد رصيد مخزني مسجل للصنف '{}' في هذا المخزن.",
                        item.product_name
                    )
                })?;

            let current_qty = stock.quantity;
            let new_qty = (current_qty - item.stock_deduction_qty).round_dp(3);
            if new_qty < dec!(0) {
                return Err(format!(
                    "الرصيد غير كافٍ للصنف '{}': المتاح ({}) والمطلوب ({}).",
                    item.product_name, current_qty, item.stock_deduction_qty
                ));
            }

            let mut active_stock: warehouse_stock::ActiveModel = stock.into();
            active_stock.quantity = Set(new_qty);
            active_stock.updated_at = Set(now_naive);
            active_stock
                .update(&tx)
                .await
                .map_err(|e| format!("فشل تحديث رصيد المخزون: {}", e))?;

            stock_movements::ActiveModel {
                warehouse_id: Set(warehouse_id),
                product_id: Set(item.product_id),
                movement_type: Set(StockMovementType::Sale),
                quantity_change: Set(-item.stock_deduction_qty),
                quantity_after: Set(new_qty),
                reference_type: Set(Some("sales_invoice".to_string())),
                reference_id: Set(Some(invoice_id)),
                notes: Set(Some(format!("صرف مبيعات فاتورة {}", invoice_number))),
                created_by_user_id: Set(req.created_by_user_id),
                ..Default::default()
            }
            .insert(&tx)
            .await
            .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
        }
    }

    // 7. تسجيل المدفوعات وتحديث الخزائن المنفصلة (كاش الدرج vs حساب التحويل)
    for (code, amount, reference_number) in &parsed_payments {
        let pm = payment_methods::Entity::find()
            .filter(payment_methods::Column::Code.eq(code))
            .filter(payment_methods::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة طريقة الدفع '{}': {}", code, e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير موجودة أو غير مفعلة.", code))?;

        let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة حساب الخزينة: {}", e))?
            .ok_or_else(|| "حساب الخزينة المرتبط بطريقة الدفع غير موجود.".to_string())?;

        let ta_id = ta.id;
        let new_balance = (ta.balance + *amount).round_dp(2);

        invoice_payments::ActiveModel {
            sales_invoice_id: Set(invoice_id),
            payment_method_id: Set(pm.id),
            treasury_account_id: Set(ta_id),
            amount: Set(*amount),
            reference_number: Set(reference_number.clone()),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ تفاصيل الدفع: {}", e))?;

        let mut active_ta: treasury_accounts::ActiveModel = ta.into();
        active_ta.balance = Set(new_balance);
        active_ta.updated_at = Set(now_naive);
        active_ta
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

        treasury_transactions::ActiveModel {
            treasury_account_id: Set(ta_id),
            payment_method_id: Set(Some(pm.id)),
            daily_closing_id: Set(Some(shift_id)),
            tx_type: Set(TreasuryTxType::Inflow),
            category: Set("sales".to_string()),
            amount: Set(*amount),
            balance_after: Set(new_balance),
            reference_type: Set(Some("sales_invoice".to_string())),
            reference_id: Set(Some(invoice_id)),
            external_ref_number: Set(reference_number.clone()),
            description: Set(Some(format!(
                "تحصيل مبيعات فاتورة {} ({})",
                invoice_number, code
            ))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة: {}", e))?;
    }

    // 8. توليد والتحقق من القيد المحاسبي المزدوج (Debit == Credit) قبل الـ COMMIT
    let entry_number = format!("JE-INV-{}", now_ts);
    let journal_lines = build_sales_journal_lines(
        &invoice_number,
        liquidity.cash_total,
        liquidity.non_cash_total,
        remaining_credit,
        total_amount,
        total_cost.round_dp(2),
    );

    let journal_entry_id = post_journal_entry_sea(
        &tx,
        &entry_number,
        "sales_invoice",
        invoice_id,
        Some(shift_id),
        &format!("قيد مبيعات فاتورة رقم {}", invoice_number),
        req.created_by_user_id,
        &journal_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد المعاملة المالية في قاعدة البيانات: {}", e))?;

    Ok(CreateSalesInvoiceResult {
        invoice_id,
        invoice_number,
        daily_closing_id: shift_id,
        journal_entry_id,
        journal_entry_number: entry_number,
        status: status_str,
        total_amount: fmt_dec2(total_amount),
        paid_amount: fmt_dec2(liquidity.total_paid),
        cash_paid: fmt_dec2(liquidity.cash_total),
        bank_transfer_paid: fmt_dec2(liquidity.bank_transfer_total),
        card_paid: fmt_dec2(liquidity.card_total),
        remaining_credit: fmt_dec2(remaining_credit),
    })
}

// ==========================================
// 2. إنشاء سند قبض عميل (تسديد الديون — SeaORM)
// ==========================================

pub async fn create_customer_receipt_db(
    req: CreateCustomerReceiptRequest,
) -> Result<CreateCustomerReceiptResult, String> {
    let amount = parse_positive_decimal(&req.amount, "amount")?.round_dp(2);
    let channel = classify_payment_channel(&req.payment_method_code)?;

    if channel == LiquidityChannel::BankTransfer {
        let has_ref = req
            .reference_number
            .as_ref()
            .map(|r| !r.trim().is_empty())
            .unwrap_or(false);
        if !has_ref {
            return Err("سند القبض عبر التحويل البنكي يتطلب إدخال رقم المرجع.".to_string());
        }
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة سند القبض: {}", e))?;

    let shift_id = require_open_shift_sales_sea(&tx, req.daily_closing_id).await?;

    let cust = customers::Entity::find()
        .filter(customers::Column::Id.eq(req.customer_id))
        .filter(customers::Column::IsActive.eq(true))
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في قراءة بيانات العميل: {}", e))?
        .ok_or_else(|| format!("العميل رقم {} غير موجود.", req.customer_id))?;

    let customer_name = cust.name.clone();
    let current_debt = cust.current_debt;
    if amount > current_debt {
        return Err(format!(
            "مبلغ السند ({}) أكبر من إجمالي مديونية العميل '{}' الحالية ({}).",
            amount, customer_name, current_debt
        ));
    }

    let new_customer_debt = (current_debt - amount).round_dp(2);
    let mut active_cust: customers::ActiveModel = cust.into();
    active_cust.current_debt = Set(new_customer_debt);
    active_cust
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث رصيد العميل: {}", e))?;

    let pm = payment_methods::Entity::find()
        .filter(payment_methods::Column::Code.eq(&req.payment_method_code))
        .filter(payment_methods::Column::IsActive.eq(true))
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
        .ok_or_else(|| format!("طريقة الدفع '{}' غير متوفرة.", req.payment_method_code))?;

    let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
        .one(&tx)
        .await
        .map_err(|e| format!("خطأ في جلب الخزينة: {}", e))?
        .ok_or_else(|| "حساب الخزينة غير موجود.".to_string())?;

    let ta_id = ta.id;
    let new_balance = (ta.balance + amount).round_dp(2);

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let receipt_number = format!("REC-{}", now_ts);

    let inserted_rec = customer_receipts::ActiveModel {
        receipt_number: Set(receipt_number.clone()),
        customer_id: Set(req.customer_id),
        payment_method_id: Set(pm.id),
        treasury_account_id: Set(ta_id),
        daily_closing_id: Set(shift_id),
        amount: Set(amount),
        reference_number: Set(req.reference_number.clone()),
        notes: Set(req.notes.clone()),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ سند القبض: {}", e))?;

    let mut active_ta: treasury_accounts::ActiveModel = ta.into();
    active_ta.balance = Set(new_balance);
    active_ta.updated_at = Set(Local::now().naive_local());
    active_ta
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

    treasury_transactions::ActiveModel {
        treasury_account_id: Set(ta_id),
        payment_method_id: Set(Some(pm.id)),
        daily_closing_id: Set(Some(shift_id)),
        tx_type: Set(TreasuryTxType::Inflow),
        category: Set("customer_payment".to_string()),
        amount: Set(amount),
        balance_after: Set(new_balance),
        reference_type: Set(Some("customer_receipt".to_string())),
        reference_id: Set(Some(inserted_rec.id)),
        external_ref_number: Set(req.reference_number.clone()),
        description: Set(Some(format!(
            "سند قبض {} من العميل {}",
            receipt_number, customer_name
        ))),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل تسجيل حركة الخزينة لسند القبض: {}", e))?;

    let entry_number = format!("JE-REC-{}", now_ts);
    let journal_lines = build_receipt_journal_lines(channel, amount, &receipt_number);
    let journal_entry_id = post_journal_entry_sea(
        &tx,
        &entry_number,
        "customer_receipt",
        inserted_rec.id,
        Some(shift_id),
        &format!("قيد تحصيل سند قبض {} - {}", receipt_number, customer_name),
        req.created_by_user_id,
        &journal_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد سند القبض: {}", e))?;

    Ok(CreateCustomerReceiptResult {
        receipt_id: inserted_rec.id,
        receipt_number,
        customer_id: req.customer_id,
        daily_closing_id: shift_id,
        journal_entry_id,
        amount: fmt_dec2(amount),
        new_customer_debt: fmt_dec2(new_customer_debt),
        payment_method_code: req.payment_method_code,
    })
}

// ==========================================
// 3. استعلامات الديون، كشف الحساب، وبيانات الـ POS (SeaORM)
// ==========================================

fn customer_model_to_dto(c: customers::Model) -> CustomerDebtDto {
    let available = (c.credit_limit - c.current_debt).max(dec!(0)).round_dp(3);
    CustomerDebtDto {
        id: c.id,
        name: c.name,
        phone: c.phone,
        address: c.address,
        vehicle_info: c.vehicle_info,
        credit_limit: c.credit_limit.round_dp(3).to_string(),
        current_debt: c.current_debt.round_dp(3).to_string(),
        available_credit: available.to_string(),
        notes: c.notes,
        created_at: c.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
    }
}

pub async fn get_customers_with_debts_db(
    only_debtors: bool,
) -> Result<Vec<CustomerDebtDto>, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let mut q = customers::Entity::find()
        .filter(customers::Column::IsActive.eq(true))
        .order_by_desc(customers::Column::CurrentDebt)
        .order_by_asc(customers::Column::Name);

    if only_debtors {
        q = q.filter(customers::Column::CurrentDebt.gt(dec!(0)));
    }

    let rows = q
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب قائمة العملاء: {}", e))?;

    Ok(rows.into_iter().map(customer_model_to_dto).collect())
}

pub async fn create_customer_db(req: CreateCustomerRequest) -> Result<CustomerDebtDto, String> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err("اسم العميل مطلوب.".to_string());
    }
    let limit = match req.credit_limit.as_deref() {
        Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "creditLimit")?.round_dp(2),
        _ => dec!(0),
    };

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let inserted = customers::ActiveModel {
        name: Set(name),
        phone: Set(req
            .phone
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)),
        address: Set(req
            .address
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)),
        vehicle_info: Set(req
            .vehicle_info
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)),
        credit_limit: Set(limit),
        notes: Set(req
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)),
        is_active: Set(true),
        ..Default::default()
    }
    .insert(&db)
    .await
    .map_err(|e| format!("فشل إضافة العميل: {}", e))?;

    Ok(customer_model_to_dto(inserted))
}

pub async fn update_customer_db(req: UpdateCustomerRequest) -> Result<CustomerDebtDto, String> {
    let name = req.name.trim().to_string();
    if name.is_empty() {
        return Err("اسم العميل مطلوب.".to_string());
    }
    let limit = match req.credit_limit.as_deref() {
        Some(s) if !s.trim().is_empty() => parse_non_negative_decimal(s, "creditLimit")?.round_dp(2),
        _ => dec!(0),
    };

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let existing = customers::Entity::find_by_id(req.id)
        .one(&db)
        .await
        .map_err(|e| format!("فشل جلب العميل: {}", e))?
        .ok_or_else(|| format!("العميل رقم {} غير موجود.", req.id))?;

    let mut active: customers::ActiveModel = existing.into();
    active.name = Set(name);
    active.phone = Set(req
        .phone
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string));
    active.address = Set(req
        .address
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string));
    active.vehicle_info = Set(req
        .vehicle_info
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string));
    active.credit_limit = Set(limit);
    active.notes = Set(req
        .notes
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string));

    let updated = active
        .update(&db)
        .await
        .map_err(|e| format!("فشل تعديل بيانات العميل: {}", e))?;

    Ok(customer_model_to_dto(updated))
}

pub async fn archive_customer_db(customer_id: i32) -> Result<bool, String> {
    let db = connect_sea_orm().await?;
    let existing = customers::Entity::find_by_id(customer_id)
        .one(&db)
        .await
        .map_err(|e| format!("فشل جلب العميل: {}", e))?;
    match existing {
        Some(cust) => {
            let mut active: customers::ActiveModel = cust.into();
            active.is_active = Set(false);
            active
                .update(&db)
                .await
                .map_err(|e| format!("فشل أرشفة العميل: {}", e))?;
            Ok(true)
        }
        None => Ok(false),
    }
}

pub async fn get_customer_statement_db(
    customer_id: i32,
) -> Result<Vec<CustomerStatementEntryDto>, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let inv_models = sales_invoices::Entity::find()
        .filter(sales_invoices::Column::CustomerId.eq(customer_id))
        .filter(sales_invoices::Column::RemainingAmount.gt(dec!(0)))
        .filter(sales_invoices::Column::Status.ne(InvoiceStatus::Cancelled))
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب فواتير كشف الحساب: {}", e))?;

    let rec_models = customer_receipts::Entity::find()
        .filter(customer_receipts::Column::CustomerId.eq(customer_id))
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب سندات قبض كشف الحساب: {}", e))?;

    let pm_map: HashMap<i32, String> = payment_methods::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|pm| (pm.id, pm.code))
        .collect();

    let mut entries: Vec<(String, CustomerStatementEntryDto)> =
        Vec::with_capacity(inv_models.len() + rec_models.len());

    for inv in inv_models {
        let ts = inv.created_at.format("%Y-%m-%d %H:%M:%S").to_string();
        entries.push((
            ts.clone(),
            CustomerStatementEntryDto {
                entry_type: "invoice".to_string(),
                reference_number: inv.invoice_number,
                created_at: ts,
                debit: fmt_dec2(inv.remaining_amount),
                credit: "0.00".to_string(),
                payment_method: Some(inv.status.as_str().to_string()),
                notes: inv.notes,
            },
        ));
    }

    for rec in rec_models {
        let ts = rec.created_at.format("%Y-%m-%d %H:%M:%S").to_string();
        entries.push((
            ts.clone(),
            CustomerStatementEntryDto {
                entry_type: "receipt".to_string(),
                reference_number: rec.receipt_number,
                created_at: ts,
                debit: "0.00".to_string(),
                credit: fmt_dec2(rec.amount),
                payment_method: pm_map.get(&rec.payment_method_id).cloned(),
                notes: rec.notes,
            },
        ));
    }

    entries.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(entries.into_iter().map(|(_, dto)| dto).collect())
}

pub async fn open_daily_shift_db(
    opening_cash_balance: String,
    opened_by_user_id: Option<i32>,
) -> Result<OpenShiftDto, String> {
    let opening =
        parse_non_negative_decimal(&opening_cash_balance, "openingCashBalance")?.round_dp(2);
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let today = Local::now().format("%Y-%m-%d").to_string();

    if let Some(dc) = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .order_by_desc(daily_closings::Column::Id)
        .one(&db)
        .await
        .map_err(|e| format!("خطأ في التحقق من اليومية المفتوحة: {}", e))?
    {
        let bdate = dc
            .business_date
            .clone()
            .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
        if bdate != today {
            if !daily_closing_has_activity(&db, dc.id).await {
                let mut active: daily_closings::ActiveModel = dc.into();
                active.business_date = Set(Some(today.clone()));
                active.opened_at = Set(Local::now().naive_local());
                let updated = active
                    .update(&db)
                    .await
                    .map_err(|e| format!("تعذر تحديث تاريخ اليومية الفارغة: {}", e))?;
                return Ok(OpenShiftDto {
                    id: updated.id,
                    business_date: today,
                    opening_cash_balance: fmt_dec2(updated.opening_cash_balance),
                    status: updated.status.as_str().to_string(),
                    opened_at: updated.opened_at.format("%Y-%m-%d %H:%M:%S").to_string(),
                });
            }
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً قبل فتح يومية اليوم ({}).",
                bdate, bdate, today
            ));
        }
        return Ok(OpenShiftDto {
            id: dc.id,
            business_date: bdate,
            opening_cash_balance: fmt_dec2(dc.opening_cash_balance),
            status: dc.status.as_str().to_string(),
            opened_at: dc.opened_at.format("%Y-%m-%d %H:%M:%S").to_string(),
        });
    }

    let created = daily_closings::ActiveModel {
        business_date: Set(Some(today.clone())),
        opened_by_user_id: Set(opened_by_user_id),
        status: Set(ShiftStatus::Open),
        opening_cash_balance: Set(opening),
        ..Default::default()
    }
    .insert(&db)
    .await
    .map_err(|e| format!("فشل فتح يومية جديدة: {}", e))?;

    Ok(OpenShiftDto {
        id: created.id,
        business_date: created.business_date.unwrap_or(today),
        opening_cash_balance: fmt_dec2(created.opening_cash_balance),
        status: created.status.as_str().to_string(),
        opened_at: created.opened_at.format("%Y-%m-%d %H:%M:%S").to_string(),
    })
}

pub async fn get_pos_bootstrap_data_db() -> Result<PosBootstrapData, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let default_warehouse_id = warehouses::Entity::find()
        .filter(warehouses::Column::IsActive.eq(true))
        .order_by_desc(warehouses::Column::IsMain)
        .order_by_asc(warehouses::Column::Id)
        .one(&db)
        .await
        .map_err(|e| format!("فشل جلب المخزن: {}", e))?
        .map(|w| w.id)
        .unwrap_or(1);

    let open_shift = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .order_by_desc(daily_closings::Column::Id)
        .one(&db)
        .await
        .map_err(|e| format!("فشل جلب اليومية المفتوحة: {}", e))?
        .map(|dc| OpenShiftDto {
            id: dc.id,
            business_date: dc
                .business_date
                .clone()
                .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string()),
            opening_cash_balance: fmt_dec2(dc.opening_cash_balance),
            status: dc.status.as_str().to_string(),
            opened_at: dc.opened_at.format("%Y-%m-%d %H:%M:%S").to_string(),
        });

    let cat_models = categories::Entity::find()
        .filter(categories::Column::IsActive.eq(true))
        .order_by_asc(categories::Column::Name)
        .all(&db)
        .await
        .unwrap_or_default();
    let cat_name_map: HashMap<i32, String> = cat_models
        .iter()
        .map(|c| (c.id, c.name.clone()))
        .collect();

    let stock_map: HashMap<i32, Decimal> = warehouse_stock::Entity::find()
        .filter(warehouse_stock::Column::WarehouseId.eq(default_warehouse_id))
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|st| (st.product_id, st.quantity))
        .collect();

    let prod_models = products::Entity::find()
        .filter(products::Column::IsActive.eq(true))
        .order_by_asc(products::Column::Name)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب الأصناف: {}", e))?;

    let products_dto = prod_models
        .into_iter()
        .map(|p| {
            let stock_qty = *stock_map.get(&p.id).unwrap_or(&dec!(0));
            PosProductDto {
                id: p.id,
                sku: p.sku,
                barcode: p.barcode,
                name: p.name,
                product_type: p.product_type.as_str().to_string(),
                category_id: p.category_id,
                category_name: p.category_id.and_then(|cid| cat_name_map.get(&cid).cloned()),
                unit: p.unit,
                cost_price: fmt_dec2(p.cost_price),
                selling_price: fmt_dec2(p.selling_price),
                units_per_box: fmt_dec3(p.units_per_box),
                box_selling_price: p.box_selling_price.map(fmt_dec2),
                min_stock_alert: fmt_dec2(p.min_stock_alert),
                stock_quantity: fmt_dec3(stock_qty),
            }
        })
        .collect();

    let categories_dto = cat_models
        .into_iter()
        .map(|c| PosCategoryDto {
            id: c.id,
            name: c.name,
        })
        .collect();

    let customers_dto = get_customers_with_debts_db(false).await?;

    let seq_preview = SeqPreviewRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT last_value::bigint AS last_value, is_called FROM sales_invoice_seq",
        [],
    ))
    .one(&db)
    .await
    .map_err(|e| format!("فشل جلب تسلسل رقم الفاتورة: {}", e))?;

    let next_seq_num: i64 = match seq_preview {
        Some(r) => {
            if r.is_called {
                r.last_value + 1
            } else {
                r.last_value.max(1)
            }
        }
        None => 1,
    };
    let next_invoice_number = format!("INV-{:04}", next_seq_num);

    Ok(PosBootstrapData {
        open_shift,
        products: products_dto,
        categories: categories_dto,
        customers: customers_dto,
        default_warehouse_id,
        next_invoice_number,
    })
}
