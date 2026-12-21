use crate::db::{connect_db, ensure_accounting_schema};
use crate::financial_validator::{
    build_receipt_journal_lines, build_sales_journal_lines, classify_payment_channel,
    compute_box_deduction_units, parse_non_negative_decimal, parse_positive_decimal,
    split_payments_by_channel, validate_credit_limit, validate_double_entry, JournalLineSpec,
    LiquidityChannel,
};
use chrono::Utc;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use tokio_postgres::Transaction;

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

// ==========================================
// دوال مساعدة داخلية للمعاملات (ACID Helpers)
// ==========================================

/// حماية الوردية: التحقق من وجود وردية مفتوحة (open) وإرجاع معرّفها
/// حماية اليومية (كل يوم بيومه): تفتح يومية تلقائياً لليوم الحالي وتمنع التداخل مع يوم سابق غير مغلق
async fn require_open_shift_tx(
    tx: &Transaction<'_>,
    requested_shift_id: Option<i32>,
) -> Result<i32, String> {
    let today = chrono::Local::now().format("%Y-%m-%d").to_string();

    if let Some(shift_id) = requested_shift_id {
        let row = tx
            .query_opt(
                "SELECT id, status::text, COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD')) FROM daily_closings WHERE id = $1 FOR UPDATE",
                &[&shift_id],
            )
            .await
            .map_err(|e| format!("خطأ في التحقق من حالة اليومية: {}", e))?
            .ok_or_else(|| format!("لم يتم العثور على اليومية رقم {}", shift_id))?;

        let status: String = row.get(1);
        let bdate: String = row.get(2);
        if status != "open" {
            return Err(format!(
                "اليومية رقم {} مغلقة بالفعل ولا يمكن تسجيل أي مبيعات أو سندات عليها.",
                shift_id
            ));
        }
        if bdate != today {
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق وترحيل يومية {} أولاً قبل بدء عمليات اليوم ({}).",
                bdate, bdate, today
            ));
        }
        Ok(shift_id)
    } else if let Some(row) = tx
        .query_opt(
            "SELECT id, COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD'))
             FROM daily_closings WHERE status = 'open' ORDER BY id DESC LIMIT 1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|e| format!("خطأ في البحث عن اليومية النشطة: {}", e))?
    {
        let shift_id: i32 = row.get(0);
        let bdate: String = row.get(1);
        if bdate != today {
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق وترحيل يومية {} أولاً قبل بدء عمليات اليوم ({}).",
                bdate, bdate, today
            ));
        }
        Ok(shift_id)
    } else {
        let last_closed = tx
            .query_opt(
                "SELECT COALESCE(actual_cash_counted, expected_cash_total, 0)::text
                 FROM daily_closings WHERE status = 'closed' ORDER BY id DESC LIMIT 1",
                &[],
            )
            .await
            .ok()
            .flatten()
            .and_then(|r| Decimal::from_str(&r.get::<_, String>(0)).ok())
            .unwrap_or(dec!(0));

        let created = tx
            .query_one(
                "INSERT INTO daily_closings (business_date, opening_cash_balance, status)
                 VALUES ($1, $2, 'open'::shift_status) RETURNING id",
                &[&today, &last_closed],
            )
            .await
            .map_err(|e| format!("تعذر فتح يومية اليوم ({}) تلقائياً: {}", today, e))?;
        Ok(created.get(0))
    }
}

/// التحقق من توازن القيد المزدوج وحفظه في journal_entries و journal_lines داخل نفس الـ Transaction
async fn post_journal_entry_tx(
    tx: &Transaction<'_>,
    entry_number: &str,
    reference_type: &str,
    reference_id: i32,
    daily_closing_id: i32,
    description: &str,
    created_by_user_id: Option<i32>,
    lines: &[JournalLineSpec],
) -> Result<i32, String> {
    // التحقق الإجباري من توازن القيد (SUM(debit) == SUM(credit)) قبل أي إدراج أو COMMIT
    let (total_debit, total_credit) = validate_double_entry(lines)?;

    let je_row = tx
        .query_one(
            "INSERT INTO journal_entries
             (entry_number, reference_type, reference_id, daily_closing_id, description, total_debit, total_credit, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
             RETURNING id",
            &[
                &entry_number,
                &reference_type,
                &reference_id,
                &daily_closing_id,
                &description,
                &total_debit,
                &total_credit,
                &created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل إنشاء رأس القيد المحاسبي: {}", e))?;

    let journal_entry_id: i32 = je_row.get(0);

    for line in lines {
        let acc_row = tx
            .query_opt(
                "SELECT id FROM accounts WHERE code = $1 AND is_active = true LIMIT 1",
                &[&line.account_code],
            )
            .await
            .map_err(|e| format!("خطأ في البحث عن الحساب {}: {}", line.account_code, e))?
            .ok_or_else(|| {
                format!(
                    "الحساب المحاسبي '{}' غير موجود أو غير مفعّل في جدول accounts.",
                    line.account_code
                )
            })?;

        let account_id: i32 = acc_row.get(0);
        let debit = line.debit.round_dp(2);
        let credit = line.credit.round_dp(2);

        tx.execute(
            "INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, description)
             VALUES ($1, $2, $3, $4, $5)",
            &[&journal_entry_id, &account_id, &debit, &credit, &line.description],
        )
        .await
        .map_err(|e| format!("فشل إدراج سطر القيد المحاسبي: {}", e))?;
    }

    Ok(journal_entry_id)
}

// ==========================================
// 1. إنشاء فاتورة مبيعات متكاملة (ACID)
// ==========================================

pub async fn create_sales_invoice_db(
    req: CreateSalesInvoiceRequest,
) -> Result<CreateSalesInvoiceResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن اعتماد فاتورة مبيعات فارغة بدون أصناف.".to_string());
    }

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    // التحقق الأولي من المدفوعات وفصل مسارات السيولة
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

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة قاعدة البيانات: {}", e))?;

    // 1. حماية الوردية (Shift Guard)
    let shift_id = require_open_shift_tx(&tx, req.daily_closing_id).await?;

    // 2. تحديد المخزن
    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => {
            let wh = tx
                .query_opt(
                    "SELECT id FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1",
                    &[],
                )
                .await
                .map_err(|e| format!("خطأ في جلب المخزن الافتراضي: {}", e))?
                .ok_or_else(|| "لا يوجد مخزن مفعّل في النظام.".to_string())?;
            wh.get(0)
        }
    };

    // 3. حساب بنود الفاتورة من قاعدة البيانات والتحقق من الكميات والتكلفة
    struct ResolvedItem {
        product_id: i32,
        product_name: String,
        product_type: String,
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

        let prod_row = tx
            .query_opt(
                "SELECT name, product_type::text, cost_price::text, units_per_box::text FROM products WHERE id = $1 AND is_active = true",
                &[&item.product_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة بيانات الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود أو غير نشط.", item.product_id))?;

        let product_name: String = prod_row.get(0);
        let product_type: String = prod_row.get(1);
        let cost_str: String = prod_row.get(2);
        let units_per_box_str: String = prod_row.get(3);
        let unit_cost = Decimal::from_str(&cost_str).unwrap_or(dec!(0));
        let units_per_box = Decimal::from_str(&units_per_box_str).unwrap_or(dec!(1));
        let stock_deduction_qty =
            compute_box_deduction_units(qty, item.sale_unit.as_deref(), units_per_box)?;

        let line_total = ((qty * unit_price) - line_discount).round_dp(2);
        if line_total <= dec!(0) {
            return Err(format!(
                "صافي قيمة الصنف '{}' يجب أن يكون أكبر من الصفر.",
                product_name
            ));
        }

        subtotal += line_total;
        total_cost += (stock_deduction_qty * unit_cost).round_dp(2);

        resolved_items.push(ResolvedItem {
            product_id: item.product_id,
            product_name,
            product_type,
            quantity: qty,
            stock_deduction_qty,
            unit_cost,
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
    let status = if remaining_credit == dec!(0) {
        "completed"
    } else if liquidity.total_paid > dec!(0) {
        "partial"
    } else {
        "credit"
    };

    // 4. فحص حد الائتمان للعميل إذا وُجد جزء آجل
    if remaining_credit > dec!(0) {
        let customer_id = req.customer_id.ok_or_else(|| {
            "يجب اختيار العميل لإتمام البيع الآجل أو الدفع الجزئي.".to_string()
        })?;

        let cust_row = tx
            .query_opt(
                "SELECT credit_limit::text, current_debt::text FROM customers WHERE id = $1 AND is_active = true FOR UPDATE",
                &[&customer_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة بيانات العميل: {}", e))?
            .ok_or_else(|| format!("العميل رقم {} غير موجود أو غير نشط.", customer_id))?;

        let limit_str: String = cust_row.get(0);
        let debt_str: String = cust_row.get(1);
        let credit_limit = Decimal::from_str(&limit_str).unwrap_or(dec!(0));
        let current_debt = Decimal::from_str(&debt_str).unwrap_or(dec!(0));

        let new_debt = validate_credit_limit(current_debt, remaining_credit, credit_limit)?;

        tx.execute(
            "UPDATE customers SET current_debt = $2 WHERE id = $1",
            &[&customer_id, &new_debt],
        )
        .await
        .map_err(|e| format!("فشل تحديث مديونية العميل: {}", e))?;
    }

    // 5. إنشاء سجل الفاتورة برقم تسلسلي تلقائي آمن
    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let seq_row = tx
        .query_one("SELECT nextval('sales_invoice_seq')::bigint", &[])
        .await
        .map_err(|e| format!("فشل توليد رقم الفاتورة التسلسلي: {}", e))?;
    let seq_num: i64 = seq_row.get(0);
    let invoice_number = format!("INV-{:04}", seq_num);

    let inv_row = tx
        .query_one(
            "INSERT INTO sales_invoices
             (invoice_number, customer_id, warehouse_id, daily_closing_id, created_by_user_id, status, subtotal, discount_amount, tax_amount, total_amount, paid_amount, remaining_amount, due_date, notes)
             VALUES ($1, $2, $3, $4, $5, $6::text::invoice_status, $7, $8, $9, $10, $11, $12, NULLIF($13, '')::timestamptz, $14)
             RETURNING id",
            &[
                &invoice_number,
                &req.customer_id,
                &warehouse_id,
                &shift_id,
                &req.created_by_user_id,
                &status,
                &subtotal,
                &discount_amount,
                &tax_amount,
                &total_amount,
                &liquidity.total_paid,
                &remaining_credit,
                &req.due_date,
                &req.notes,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ فاتورة المبيعات: {}", e))?;

    let invoice_id: i32 = inv_row.get(0);

    // 6. إدراج بنود الفاتورة وخصم المخزون وتسجيل حركات المخزون
    for item in &resolved_items {
        tx.execute(
            "INSERT INTO sales_invoice_items
             (invoice_id, product_id, quantity, unit_cost, unit_price, discount, line_total)
             VALUES ($1, $2, $3, $4, $5, $6, $7)",
            &[
                &invoice_id,
                &item.product_id,
                &item.quantity,
                &item.unit_cost,
                &item.unit_price,
                &item.discount,
                &item.line_total,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ بند الفاتورة: {}", e))?;

        // خصم المخزون للأصناف المادية (غير الخدمات)
        if item.product_type != "service" {
            let stock_row = tx
                .query_opt(
                    "SELECT id, quantity::text FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE",
                    &[&warehouse_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في فحص رصيد المخزون: {}", e))?
                .ok_or_else(|| {
                    format!(
                        "لا يوجد رصيد مخزني مسجل للصنف '{}' في هذا المخزن.",
                        item.product_name
                    )
                })?;

            let stock_id: i32 = stock_row.get(0);
            let qty_str: String = stock_row.get(1);
            let current_qty = Decimal::from_str(&qty_str).unwrap_or(dec!(0));
            let new_qty = (current_qty - item.stock_deduction_qty).round_dp(3);

            if new_qty < dec!(0) {
                return Err(format!(
                    "الرصيد غير كافٍ للصنف '{}': المتاح ({}) والمطلوب ({}).",
                    item.product_name, current_qty, item.stock_deduction_qty
                ));
            }

            tx.execute(
                "UPDATE warehouse_stock SET quantity = $2, updated_at = NOW() WHERE id = $1",
                &[&stock_id, &new_qty],
            )
            .await
            .map_err(|e| format!("فشل تحديث رصيد المخزون: {}", e))?;

            let qty_change = -item.stock_deduction_qty;
            tx.execute(
                "INSERT INTO stock_movements
                 (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes, created_by_user_id)
                 VALUES ($1, $2, 'sale'::stock_movement_type, $3, $4, 'sales_invoice', $5, $6, $7)",
                &[
                    &warehouse_id,
                    &item.product_id,
                    &qty_change,
                    &new_qty,
                    &invoice_id,
                    &format!("صرف مبيعات فاتورة {}", invoice_number),
                    &req.created_by_user_id,
                ],
            )
            .await
            .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
        }
    }

    // 7. تسجيل المدفوعات وتحديث الخزائن المنفصلة (كاش الدرج vs حساب التحويل)
    for (code, amount, reference_number) in &parsed_payments {
        let pm_row = tx
            .query_opt(
                "SELECT pm.id, pm.treasury_account_id, ta.balance::text
                 FROM payment_methods pm
                 JOIN treasury_accounts ta ON ta.id = pm.treasury_account_id
                 WHERE pm.code = $1 AND pm.is_active = true
                 FOR UPDATE OF ta",
                &[code],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة طريقة الدفع '{}': {}", code, e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير موجودة أو غير مفعلة.", code))?;

        let payment_method_id: i32 = pm_row.get(0);
        let treasury_account_id: i32 = pm_row.get(1);
        let bal_str: String = pm_row.get(2);
        let current_balance = Decimal::from_str(&bal_str).unwrap_or(dec!(0));
        let new_balance = (current_balance + *amount).round_dp(2);

        tx.execute(
            "INSERT INTO invoice_payments
             (sales_invoice_id, payment_method_id, treasury_account_id, amount, reference_number)
             VALUES ($1, $2, $3, $4, $5)",
            &[
                &invoice_id,
                &payment_method_id,
                &treasury_account_id,
                amount,
                reference_number,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ تفاصيل الدفع: {}", e))?;

        tx.execute(
            "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
            &[&treasury_account_id, &new_balance],
        )
        .await
        .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

        tx.execute(
            "INSERT INTO treasury_transactions
             (treasury_account_id, payment_method_id, daily_closing_id, tx_type, category, amount, balance_after, reference_type, reference_id, external_ref_number, description, created_by_user_id)
             VALUES ($1, $2, $3, 'inflow'::treasury_tx_type, 'sales', $4, $5, 'sales_invoice', $6, $7, $8, $9)",
            &[
                &treasury_account_id,
                &payment_method_id,
                &shift_id,
                amount,
                &new_balance,
                &invoice_id,
                reference_number,
                &format!("تحصيل مبيعات فاتورة {} ({})", invoice_number, code),
                &req.created_by_user_id,
            ],
        )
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

    let journal_entry_id = post_journal_entry_tx(
        &tx,
        &entry_number,
        "sales_invoice",
        invoice_id,
        shift_id,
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
        status: status.to_string(),
        total_amount: total_amount.to_string(),
        paid_amount: liquidity.total_paid.to_string(),
        cash_paid: liquidity.cash_total.to_string(),
        bank_transfer_paid: liquidity.bank_transfer_total.to_string(),
        card_paid: liquidity.card_total.to_string(),
        remaining_credit: remaining_credit.to_string(),
    })
}

// ==========================================
// 2. إنشاء سند قبض عميل (تسديد الديون)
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

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة سند القبض: {}", e))?;

    // 1. حماية الوردية (Shift Guard)
    let shift_id = require_open_shift_tx(&tx, req.daily_closing_id).await?;

    // 2. قفل سجل العميل والتحقق من المديونية
    let cust_row = tx
        .query_opt(
            "SELECT name, current_debt::text FROM customers WHERE id = $1 AND is_active = true FOR UPDATE",
            &[&req.customer_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة بيانات العميل: {}", e))?
        .ok_or_else(|| format!("العميل رقم {} غير موجود.", req.customer_id))?;

    let customer_name: String = cust_row.get(0);
    let debt_str: String = cust_row.get(1);
    let current_debt = Decimal::from_str(&debt_str).unwrap_or(dec!(0));

    if amount > current_debt {
        return Err(format!(
            "مبلغ السند ({}) أكبر من إجمالي مديونية العميل '{}' الحالية ({}).",
            amount, customer_name, current_debt
        ));
    }

    let new_customer_debt = (current_debt - amount).round_dp(2);

    // 3. تحديث مديونية العميل
    tx.execute(
        "UPDATE customers SET current_debt = $2 WHERE id = $1",
        &[&req.customer_id, &new_customer_debt],
    )
    .await
    .map_err(|e| format!("فشل تحديث رصيد العميل: {}", e))?;

    // 4. جلب طريقة الدفع والخزينة المربوطة بها (كاش أو بنك)
    let pm_row = tx
        .query_opt(
            "SELECT pm.id, pm.treasury_account_id, ta.balance::text
             FROM payment_methods pm
             JOIN treasury_accounts ta ON ta.id = pm.treasury_account_id
             WHERE pm.code = $1 AND pm.is_active = true
             FOR UPDATE OF ta",
            &[&req.payment_method_code],
        )
        .await
        .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
        .ok_or_else(|| format!("طريقة الدفع '{}' غير متوفرة.", req.payment_method_code))?;

    let payment_method_id: i32 = pm_row.get(0);
    let treasury_account_id: i32 = pm_row.get(1);
    let bal_str: String = pm_row.get(2);
    let current_balance = Decimal::from_str(&bal_str).unwrap_or(dec!(0));
    let new_balance = (current_balance + amount).round_dp(2);

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let receipt_number = format!("REC-{}", now_ts);

    let rec_row = tx
        .query_one(
            "INSERT INTO customer_receipts
             (receipt_number, customer_id, payment_method_id, treasury_account_id, daily_closing_id, amount, reference_number, notes, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id",
            &[
                &receipt_number,
                &req.customer_id,
                &payment_method_id,
                &treasury_account_id,
                &shift_id,
                &amount,
                &req.reference_number,
                &req.notes,
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ سند القبض: {}", e))?;

    let receipt_id: i32 = rec_row.get(0);

    // 5. تحديث الخزينة وتسجيل حركة الخزينة
    tx.execute(
        "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
        &[&treasury_account_id, &new_balance],
    )
    .await
    .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

    tx.execute(
        "INSERT INTO treasury_transactions
         (treasury_account_id, payment_method_id, daily_closing_id, tx_type, category, amount, balance_after, reference_type, reference_id, external_ref_number, description, created_by_user_id)
         VALUES ($1, $2, $3, 'inflow'::treasury_tx_type, 'customer_payment', $4, $5, 'customer_receipt', $6, $7, $8, $9)",
        &[
            &treasury_account_id,
            &payment_method_id,
            &shift_id,
            &amount,
            &new_balance,
            &receipt_id,
            &req.reference_number,
            &format!("سند قبض {} من العميل {}", receipt_number, customer_name),
            &req.created_by_user_id,
        ],
    )
    .await
    .map_err(|e| format!("فشل تسجيل حركة الخزينة لسند القبض: {}", e))?;

    // 6. القيد المحاسبي المزدوج لسند القبض
    let entry_number = format!("JE-REC-{}", now_ts);
    let journal_lines = build_receipt_journal_lines(channel, amount, &receipt_number);
    let journal_entry_id = post_journal_entry_tx(
        &tx,
        &entry_number,
        "customer_receipt",
        receipt_id,
        shift_id,
        &format!("قيد تحصيل سند قبض {} - {}", receipt_number, customer_name),
        req.created_by_user_id,
        &journal_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد سند القبض: {}", e))?;

    Ok(CreateCustomerReceiptResult {
        receipt_id,
        receipt_number,
        customer_id: req.customer_id,
        daily_closing_id: shift_id,
        journal_entry_id,
        amount: amount.to_string(),
        new_customer_debt: new_customer_debt.to_string(),
        payment_method_code: req.payment_method_code,
    })
}

// ==========================================
// 3. استعلامات الديون، كشف الحساب، وبيانات الـ POS
// ==========================================

pub async fn get_customers_with_debts_db(only_debtors: bool) -> Result<Vec<CustomerDebtDto>, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let sql = if only_debtors {
        "SELECT id, name, phone, address, vehicle_info, credit_limit::text, current_debt::text, notes, created_at::text
         FROM customers
         WHERE is_active = true AND current_debt > 0
         ORDER BY current_debt DESC, name ASC"
    } else {
        "SELECT id, name, phone, address, vehicle_info, credit_limit::text, current_debt::text, notes, created_at::text
         FROM customers
         WHERE is_active = true
         ORDER BY current_debt DESC, name ASC"
    };

    let rows = client
        .query(sql, &[])
        .await
        .map_err(|e| format!("فشل جلب قائمة العملاء: {}", e))?;

    let mut list = Vec::new();
    for row in rows {
        let limit_str: String = row.get(5);
        let debt_str: String = row.get(6);
        let limit = Decimal::from_str(&limit_str).unwrap_or(dec!(0));
        let debt = Decimal::from_str(&debt_str).unwrap_or(dec!(0));
        let available = (limit - debt).max(dec!(0)).round_dp(3);

        list.push(CustomerDebtDto {
            id: row.get(0),
            name: row.get(1),
            phone: row.get(2),
            address: row.get(3),
            vehicle_info: row.get(4),
            credit_limit: limit.round_dp(3).to_string(),
            current_debt: debt.round_dp(3).to_string(),
            available_credit: available.to_string(),
            notes: row.get(7),
            created_at: row.get(8),
        });
    }

    Ok(list)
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

    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let row = client
        .query_one(
            "INSERT INTO customers (name, phone, address, vehicle_info, credit_limit, notes, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, true)
             RETURNING id, name, phone, address, vehicle_info, credit_limit::text, current_debt::text, notes, created_at::text",
            &[
                &name,
                &req.phone.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &req.address.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &req.vehicle_info.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &limit,
                &req.notes.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            ],
        )
        .await
        .map_err(|e| format!("فشل إضافة العميل: {}", e))?;

    Ok(CustomerDebtDto {
        id: row.get(0),
        name: row.get(1),
        phone: row.get(2),
        address: row.get(3),
        vehicle_info: row.get(4),
        credit_limit: row.get(5),
        current_debt: row.get(6),
        available_credit: row.get(5),
        notes: row.get(7),
        created_at: row.get(8),
    })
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

    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let row = client
        .query_one(
            "UPDATE customers
             SET name = $2, phone = $3, address = $4, vehicle_info = $5, credit_limit = $6, notes = $7
             WHERE id = $1
             RETURNING id, name, phone, address, vehicle_info, credit_limit::text, current_debt::text, notes, created_at::text",
            &[
                &req.id,
                &name,
                &req.phone.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &req.address.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &req.vehicle_info.as_deref().map(str::trim).filter(|s| !s.is_empty()),
                &limit,
                &req.notes.as_deref().map(str::trim).filter(|s| !s.is_empty()),
            ],
        )
        .await
        .map_err(|e| format!("فشل تعديل بيانات العميل: {}", e))?;

    let lim = Decimal::from_str(&row.get::<_, String>(5)).unwrap_or(dec!(0));
    let debt = Decimal::from_str(&row.get::<_, String>(6)).unwrap_or(dec!(0));
    let avail = (lim - debt).max(dec!(0)).round_dp(2);

    Ok(CustomerDebtDto {
        id: row.get(0),
        name: row.get(1),
        phone: row.get(2),
        address: row.get(3),
        vehicle_info: row.get(4),
        credit_limit: row.get(5),
        current_debt: row.get(6),
        available_credit: avail.to_string(),
        notes: row.get(7),
        created_at: row.get(8),
    })
}

pub async fn archive_customer_db(customer_id: i32) -> Result<bool, String> {
    let client = connect_db().await?;
    let affected = client
        .execute(
            "UPDATE customers SET is_active = false WHERE id = $1",
            &[&customer_id],
        )
        .await
        .map_err(|e| format!("فشل أرشفة العميل: {}", e))?;
    Ok(affected > 0)
}

pub async fn get_customer_statement_db(
    customer_id: i32,
) -> Result<Vec<CustomerStatementEntryDto>, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let rows = client
        .query(
            "SELECT * FROM (
                SELECT 'invoice' AS entry_type,
                       invoice_number AS reference_number,
                       created_at::text AS created_at,
                       remaining_amount::text AS debit,
                       '0.00' AS credit,
                       status::text AS payment_method,
                       notes
                FROM sales_invoices
                WHERE customer_id = $1 AND remaining_amount > 0 AND status != 'cancelled'
                UNION ALL
                SELECT 'receipt' AS entry_type,
                       cr.receipt_number AS reference_number,
                       cr.created_at::text AS created_at,
                       '0.00' AS debit,
                       cr.amount::text AS credit,
                       pm.code AS payment_method,
                       cr.notes
                FROM customer_receipts cr
                JOIN payment_methods pm ON pm.id = cr.payment_method_id
                WHERE cr.customer_id = $1
            ) t
            ORDER BY created_at DESC",
            &[&customer_id],
        )
        .await
        .map_err(|e| format!("فشل جلب كشف حساب العميل: {}", e))?;

    Ok(rows
        .into_iter()
        .map(|row| CustomerStatementEntryDto {
            entry_type: row.get(0),
            reference_number: row.get(1),
            created_at: row.get(2),
            debit: row.get(3),
            credit: row.get(4),
            payment_method: row.get(5),
            notes: row.get(6),
        })
        .collect())
}

pub async fn open_daily_shift_db(
    opening_cash_balance: String,
    opened_by_user_id: Option<i32>,
) -> Result<OpenShiftDto, String> {
    let opening = parse_non_negative_decimal(&opening_cash_balance, "openingCashBalance")?.round_dp(2);
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let today = chrono::Local::now().format("%Y-%m-%d").to_string();

    let existing = client
        .query_opt(
            "SELECT id, COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD')), opening_cash_balance::text, status::text, opened_at::text
             FROM daily_closings WHERE status = 'open' ORDER BY id DESC LIMIT 1",
            &[],
        )
        .await
        .map_err(|e| format!("خطأ في التحقق من اليومية المفتوحة: {}", e))?;

    if let Some(row) = existing {
        let bdate: String = row.get(1);
        if bdate != today {
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً قبل فتح يومية اليوم ({}).",
                bdate, bdate, today
            ));
        }
        return Ok(OpenShiftDto {
            id: row.get(0),
            business_date: bdate,
            opening_cash_balance: row.get(2),
            status: row.get(3),
            opened_at: row.get(4),
        });
    }

    let row = client
        .query_one(
            "INSERT INTO daily_closings (business_date, opened_by_user_id, status, opening_cash_balance)
             VALUES ($1, $2, 'open'::shift_status, $3)
             RETURNING id, business_date, opening_cash_balance::text, status::text, opened_at::text",
            &[&today, &opened_by_user_id, &opening],
        )
        .await
        .map_err(|e| format!("فشل فتح يومية جديدة: {}", e))?;

    Ok(OpenShiftDto {
        id: row.get(0),
        business_date: row.get(1),
        opening_cash_balance: row.get(2),
        status: row.get(3),
        opened_at: row.get(4),
    })
}

pub async fn get_pos_bootstrap_data_db() -> Result<PosBootstrapData, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let wh_row = client
        .query_opt(
            "SELECT id FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب المخزن: {}", e))?;
    let default_warehouse_id: i32 = wh_row.map(|r| r.get(0)).unwrap_or(1);

    let shift_row = client
        .query_opt(
            "SELECT id, COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD')), opening_cash_balance::text, status::text, opened_at::text
             FROM daily_closings WHERE status = 'open' ORDER BY id DESC LIMIT 1",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب اليومية المفتوحة: {}", e))?;

    let open_shift = shift_row.map(|row| OpenShiftDto {
        id: row.get(0),
        business_date: row.get(1),
        opening_cash_balance: row.get(2),
        status: row.get(3),
        opened_at: row.get(4),
    });

    let prod_rows = client
        .query(
            "SELECT p.id, p.sku, p.barcode, p.name, p.product_type::text, p.category_id, c.name, p.unit,
                    p.cost_price::text, p.selling_price::text,
                    p.units_per_box::text, p.box_selling_price::text,
                    p.min_stock_alert::text,
                    COALESCE(ws.quantity, 0)::text AS stock_qty
             FROM products p
             LEFT JOIN categories c ON c.id = p.category_id
             LEFT JOIN warehouse_stock ws ON ws.product_id = p.id AND ws.warehouse_id = $1
             WHERE p.is_active = true
             ORDER BY p.name ASC",
            &[&default_warehouse_id],
        )
        .await
        .map_err(|e| format!("فشل جلب الأصناف: {}", e))?;

    let products = prod_rows
        .into_iter()
        .map(|row| PosProductDto {
            id: row.get(0),
            sku: row.get(1),
            barcode: row.get(2),
            name: row.get(3),
            product_type: row.get(4),
            category_id: row.get(5),
            category_name: row.get(6),
            unit: row.get(7),
            cost_price: row.get(8),
            selling_price: row.get(9),
            units_per_box: row.get(10),
            box_selling_price: row.get(11),
            min_stock_alert: row.get(12),
            stock_quantity: row.get(13),
        })
        .collect();

    let cat_rows = client
        .query(
            "SELECT id, name FROM categories WHERE is_active = true ORDER BY name ASC",
            &[],
        )
        .await
        .unwrap_or_default();
    let categories = cat_rows
        .into_iter()
        .map(|r| PosCategoryDto {
            id: r.get(0),
            name: r.get(1),
        })
        .collect();

    let customers = get_customers_with_debts_db(false).await?;

    let seq_preview_row = client
        .query_opt(
            "SELECT last_value::bigint, is_called FROM sales_invoice_seq",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب تسلسل رقم الفاتورة: {}", e))?;
    let next_seq_num: i64 = match seq_preview_row {
        Some(r) => {
            let last_val: i64 = r.get(0);
            let is_called: bool = r.get(1);
            if is_called { last_val + 1 } else { last_val.max(1) }
        }
        None => 1,
    };
    let next_invoice_number = format!("INV-{:04}", next_seq_num);

    Ok(PosBootstrapData {
        open_shift,
        products,
        categories,
        customers,
        default_warehouse_id,
        next_invoice_number,
    })
}
