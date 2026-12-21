use crate::db::{connect_db, ensure_accounting_schema};
use crate::financial_validator::{
    build_damaged_inventory_journal_lines, build_purchase_credit_journal_lines,
    build_transport_expense_journal_lines, classify_payment_channel, parse_non_negative_decimal,
    parse_positive_decimal, validate_double_entry, JournalLineSpec, LiquidityChannel,
};
use chrono::Utc;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use tokio_postgres::Transaction;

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

async fn post_journal_entry_tx(
    tx: &Transaction<'_>,
    entry_number: &str,
    reference_type: &str,
    reference_id: i32,
    daily_closing_id: Option<i32>,
    description: &str,
    created_by_user_id: Option<i32>,
    lines: &[JournalLineSpec],
) -> Result<i32, String> {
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
        .map_err(|e| format!("فشل إنشاء القيد المحاسبي: {}", e))?;
    let journal_entry_id: i32 = je_row.get(0);

    for line in lines {
        let acc_row = tx
            .query_opt(
                "SELECT id FROM accounts WHERE code = $1 AND is_active = true LIMIT 1",
                &[&line.account_code],
            )
            .await
            .map_err(|e| format!("خطأ في جلب الحساب {}: {}", line.account_code, e))?
            .ok_or_else(|| format!("الحساب '{}' غير موجود.", line.account_code))?;
        let account_id: i32 = acc_row.get(0);
        let debit = line.debit.round_dp(2);
        let credit = line.credit.round_dp(2);
        tx.execute(
            "INSERT INTO journal_lines (journal_entry_id, account_id, debit, credit, description)
             VALUES ($1, $2, $3, $4, $5)",
            &[&journal_entry_id, &account_id, &debit, &credit, &line.description],
        )
        .await
        .map_err(|e| format!("فشل حفظ سطر القيد: {}", e))?;
    }
    Ok(journal_entry_id)
}

// ==========================================
// 1. مصروفات النقل (Transport Expenses)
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

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة مصروف النقل: {}", e))?;

    // إذا كان الدفع كاش من الدرج، يجب ربطه بالوردية المفتوحة
    let shift_id: Option<i32> = if let Some(id) = req.daily_closing_id {
        let row = tx
            .query_opt("SELECT status::text FROM daily_closings WHERE id = $1 FOR UPDATE", &[&id])
            .await
            .map_err(|e| format!("خطأ في فحص الوردية: {}", e))?
            .ok_or_else(|| "الوردية غير موجودة.".to_string())?;
        if row.get::<_, String>(0) != "open" {
            return Err("الوردية مغلقة ولا يمكن تسجيل مصروف نقل عليها.".to_string());
        }
        Some(id)
    } else if channel == LiquidityChannel::CashDrawer {
        if let Some(row) = tx
            .query_opt(
                "SELECT id FROM daily_closings WHERE status = 'open' ORDER BY id DESC LIMIT 1 FOR UPDATE",
                &[],
            )
            .await
            .map_err(|e| format!("خطأ في فحص اليومية النشطة: {}", e))?
        {
            Some(row.get(0))
        } else {
            let created = tx
                .query_one(
                    "INSERT INTO daily_closings (opening_cash_balance, status) VALUES (0.00, 'open') RETURNING id",
                    &[],
                )
                .await
                .map_err(|e| format!("تعذر فتح اليومية تلقائياً لمصروف النقل: {}", e))?;
            Some(created.get(0))
        }
    } else {
        None
    };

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
        .ok_or_else(|| format!("طريقة الدفع '{}' غير متاحة.", req.payment_method_code))?;

    let payment_method_id: i32 = pm_row.get(0);
    let treasury_account_id: i32 = pm_row.get(1);
    let cur_bal = Decimal::from_str(&pm_row.get::<_, String>(2)).unwrap_or(dec!(0));
    let new_bal = (cur_bal - amount).round_dp(2);

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let expense_number = format!("TRN-{}", now_ts);

    let row = tx
        .query_one(
            "INSERT INTO transport_expenses
             (expense_number, daily_closing_id, purchase_invoice_id, payment_method_id, treasury_account_id, payment_method_code, amount, carrier_name, reference_number, notes, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id, created_at::text",
            &[
                &expense_number,
                &shift_id,
                &req.purchase_invoice_id,
                &payment_method_id,
                &treasury_account_id,
                &req.payment_method_code,
                &amount,
                &req.carrier_name,
                &req.reference_number,
                &req.notes,
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ مصروف النقل: {}", e))?;

    let expense_id: i32 = row.get(0);
    let created_at: String = row.get(1);

    tx.execute(
        "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
        &[&treasury_account_id, &new_bal],
    )
    .await
    .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

    tx.execute(
        "INSERT INTO treasury_transactions
         (treasury_account_id, payment_method_id, daily_closing_id, tx_type, category, amount, balance_after, reference_type, reference_id, external_ref_number, description, created_by_user_id)
         VALUES ($1, $2, $3, 'outflow'::treasury_tx_type, 'transport_expense', $4, $5, 'transport_expense', $6, $7, $8, $9)",
        &[
            &treasury_account_id,
            &payment_method_id,
            &shift_id,
            &amount,
            &new_bal,
            &expense_id,
            &req.reference_number,
            &format!("مصروف نقل {} ({})", expense_number, req.carrier_name.as_deref().unwrap_or("شحن")),
            &req.created_by_user_id,
        ],
    )
    .await
    .map_err(|e| format!("فشل تسجيل حركة الخزينة لمصروف النقل: {}", e))?;

    let je_lines = build_transport_expense_journal_lines(&expense_number, channel, amount)?;
    post_journal_entry_tx(
        &tx,
        &format!("JE-TRN-{}", now_ts),
        "transport_expense",
        expense_id,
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
        id: expense_id,
        expense_number,
        payment_method_code: req.payment_method_code,
        amount: amount.to_string(),
        carrier_name: req.carrier_name,
        reference_number: req.reference_number,
        notes: req.notes,
        created_at,
    })
}

// ==========================================
// 2. فواتير الشراء الآجلة (Purchase Credit Invoices)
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

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة فاتورة الشراء: {}", e))?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => {
            let wh = tx
                .query_opt(
                    "SELECT id FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1",
                    &[],
                )
                .await
                .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
                .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?;
            wh.get(0)
        }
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
    let status = if remaining_amount == dec!(0) {
        "completed"
    } else if paid_amount > dec!(0) {
        "partial"
    } else {
        "credit"
    };

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let invoice_number = format!("PINV-{}", now_ts);

    let inv_row = tx
        .query_one(
            "INSERT INTO purchase_invoices
             (invoice_number, supplier_id, warehouse_id, created_by_user_id, status, total_amount, paid_amount, remaining_amount, due_date, notes)
             VALUES ($1, $2, $3, $4, $5::text::invoice_status, $6, $7, $8, NULLIF($9, '')::timestamptz, $10)
             RETURNING id",
            &[
                &invoice_number,
                &req.supplier_id,
                &warehouse_id,
                &req.created_by_user_id,
                &status,
                &total_amount,
                &paid_amount,
                &remaining_amount,
                &req.due_date,
                &req.notes,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ فاتورة الشراء: {}", e))?;

    let invoice_id: i32 = inv_row.get(0);

    for item in &resolved {
        tx.execute(
            "INSERT INTO purchase_invoice_items (purchase_invoice_id, product_id, quantity, unit_cost, line_total)
             VALUES ($1, $2, $3, $4, $5)",
            &[&invoice_id, &item.product_id, &item.quantity, &item.unit_cost, &item.line_total],
        )
        .await
        .map_err(|e| format!("فشل حفظ بند فاتورة الشراء: {}", e))?;

        let stock_row = tx
            .query_opt(
                "SELECT id, quantity::text FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE",
                &[&warehouse_id, &item.product_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?;
        let new_qty = if let Some(r) = stock_row {
            let sid: i32 = r.get(0);
            let cur = Decimal::from_str(&r.get::<_, String>(1)).unwrap_or(dec!(0));
            let upd = (cur + item.quantity).round_dp(3);
            tx.execute("UPDATE warehouse_stock SET quantity = $2, updated_at = NOW() WHERE id = $1", &[&sid, &upd])
                .await
                .map_err(|e| format!("فشل تحديث المخزون: {}", e))?;
            upd
        } else {
            tx.execute(
                "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) VALUES ($1, $2, $3)",
                &[&warehouse_id, &item.product_id, &item.quantity],
            )
            .await
            .map_err(|e| format!("فشل إنشاء رصيد مخزون: {}", e))?;
            item.quantity
        };

        tx.execute(
            "INSERT INTO stock_movements (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes, created_by_user_id)
             VALUES ($1, $2, 'purchase'::stock_movement_type, $3, $4, 'purchase_invoice', $5, $6, $7)",
            &[&warehouse_id, &item.product_id, &item.quantity, &new_qty, &invoice_id, &format!("توريد فاتورة {}", invoice_number), &req.created_by_user_id],
        )
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if remaining_amount > dec!(0) {
        let sup_row = tx
            .query_opt("SELECT current_balance::text FROM suppliers WHERE id = $1 FOR UPDATE", &[&req.supplier_id])
            .await
            .map_err(|e| format!("خطأ في قراءة رصيد المورد: {}", e))?
            .ok_or_else(|| "المورد غير موجود.".to_string())?;
        let cur_bal = Decimal::from_str(&sup_row.get::<_, String>(0)).unwrap_or(dec!(0));
        let new_bal = (cur_bal + remaining_amount).round_dp(2);
        tx.execute("UPDATE suppliers SET current_balance = $2 WHERE id = $1", &[&req.supplier_id, &new_bal])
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
        let pm_row = tx
            .query_opt(
                "SELECT pm.id, pm.treasury_account_id, ta.balance::text
                 FROM payment_methods pm
                 JOIN treasury_accounts ta ON ta.id = pm.treasury_account_id
                 WHERE pm.code = $1 AND pm.is_active = true FOR UPDATE OF ta",
                &[&method],
            )
            .await
            .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير مفعلة.", method))?;
        let pm_id: i32 = pm_row.get(0);
        let ta_id: i32 = pm_row.get(1);
        let cur = Decimal::from_str(&pm_row.get::<_, String>(2)).unwrap_or(dec!(0));
        let upd = (cur - paid_amount).round_dp(2);
        tx.execute("UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1", &[&ta_id, &upd])
            .await
            .map_err(|e| format!("فشل تحديث الخزينة: {}", e))?;
        tx.execute(
            "INSERT INTO treasury_transactions (treasury_account_id, payment_method_id, tx_type, category, amount, balance_after, reference_type, reference_id, description, created_by_user_id)
             VALUES ($1, $2, 'outflow'::treasury_tx_type, 'purchase', $3, $4, 'purchase_invoice', $5, $6, $7)",
            &[&ta_id, &pm_id, &paid_amount, &upd, &invoice_id, &format!("سداد فاتورة شراء {}", invoice_number), &req.created_by_user_id],
        )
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
    let journal_entry_id = post_journal_entry_tx(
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
        status: status.to_string(),
        total_amount: total_amount.to_string(),
        paid_amount: paid_amount.to_string(),
        remaining_amount: remaining_amount.to_string(),
        journal_entry_id,
    })
}

// ==========================================
// 3. جرد التالف (Damaged Inventory / Write-off)
// ==========================================

pub async fn record_damaged_inventory_db(
    req: RecordDamagedInventoryRequest,
) -> Result<DamagedInventoryDto, String> {
    let quantity = parse_positive_decimal(&req.quantity, "quantity")?.round_dp(3);
    if req.reason.trim().is_empty() {
        return Err("يرجى إدخال سبب التلف.".to_string());
    }

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة جرد التالف: {}", e))?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => {
            let wh = tx
                .query_opt(
                    "SELECT id FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1",
                    &[],
                )
                .await
                .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
                .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?;
            wh.get(0)
        }
    };

    let prod_row = tx
        .query_opt(
            "SELECT name, cost_price::text FROM products WHERE id = $1",
            &[&req.product_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
        .ok_or_else(|| "الصنف غير موجود.".to_string())?;
    let product_name: String = prod_row.get(0);
    let unit_cost = Decimal::from_str(&prod_row.get::<_, String>(1)).unwrap_or(dec!(0));
    let total_loss = (quantity * unit_cost).round_dp(2);

    let stock_row = tx
        .query_opt(
            "SELECT id, quantity::text FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE",
            &[&warehouse_id, &req.product_id],
        )
        .await
        .map_err(|e| format!("خطأ في فحص المخزون: {}", e))?
        .ok_or_else(|| format!("لا يوجد رصيد مخزني للصنف '{}'.", product_name))?;

    let stock_id: i32 = stock_row.get(0);
    let cur_qty = Decimal::from_str(&stock_row.get::<_, String>(1)).unwrap_or(dec!(0));
    let new_qty = (cur_qty - quantity).round_dp(3);
    if new_qty < dec!(0) {
        return Err(format!(
            "الكمية التالفة ({}) أكبر من الرصيد المتاح ({}) للصنف '{}'.",
            quantity, cur_qty, product_name
        ));
    }

    tx.execute(
        "UPDATE warehouse_stock SET quantity = $2, updated_at = NOW() WHERE id = $1",
        &[&stock_id, &new_qty],
    )
    .await
    .map_err(|e| format!("فشل خصم التالف من المخزون: {}", e))?;

    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let record_number = format!("DMG-{}", now_ts);

    let dmg_row = tx
        .query_one(
            "INSERT INTO damaged_inventory
             (record_number, warehouse_id, product_id, quantity, unit_cost, total_loss, reason, damaged_at, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE(NULLIF($8, '')::timestamptz, NOW()), $9)
             RETURNING id, damaged_at::text",
            &[
                &record_number,
                &warehouse_id,
                &req.product_id,
                &quantity,
                &unit_cost,
                &total_loss,
                &req.reason.trim(),
                &req.damaged_at,
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ سجل التالف: {}", e))?;

    let dmg_id: i32 = dmg_row.get(0);
    let damaged_at: String = dmg_row.get(1);

    let qty_change = -quantity;
    tx.execute(
        "INSERT INTO stock_movements
         (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes, created_by_user_id)
         VALUES ($1, $2, 'damaged'::stock_movement_type, $3, $4, 'damaged_inventory', $5, $6, $7)",
        &[
            &warehouse_id,
            &req.product_id,
            &qty_change,
            &new_qty,
            &dmg_id,
            &format!("تالف مخزني {}: {}", record_number, req.reason.trim()),
            &req.created_by_user_id,
        ],
    )
    .await
    .map_err(|e| format!("فشل تسجيل حركة المخزون للتالف: {}", e))?;

    if total_loss > dec!(0) {
        let je_lines = build_damaged_inventory_journal_lines(&record_number, total_loss)?;
        post_journal_entry_tx(
            &tx,
            &format!("JE-DMG-{}", now_ts),
            "damaged_inventory",
            dmg_id,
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
        id: dmg_id,
        record_number,
        product_id: req.product_id,
        product_name,
        quantity: quantity.to_string(),
        unit_cost: unit_cost.to_string(),
        total_loss: total_loss.to_string(),
        reason: req.reason,
        damaged_at,
    })
}

// ==========================================
// 4. أرشيف فواتير البيع وتفاصيلها (Sales Invoices Archive)
// ==========================================

pub async fn get_sales_invoices_archive_db(
    filter: SalesArchiveFilter,
) -> Result<SalesArchiveResponse, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let page = filter.page.unwrap_or(1).max(1);
    let page_size = filter.page_size.unwrap_or(10).clamp(1, 100);
    let offset = (page - 1) * page_size;
    let search = filter
        .search
        .as_deref()
        .map(|s| format!("%{}%", s.trim()))
        .unwrap_or_else(|| "%".to_string());
    let status = filter.status.unwrap_or_else(|| "all".to_string());
    let payment_method = filter.payment_method.unwrap_or_else(|| "all".to_string());
    let from_date = filter.from_date.unwrap_or_default();
    let to_date = filter.to_date.unwrap_or_default();

    let count_row = client
        .query_one(
            "SELECT COUNT(*)
             FROM sales_invoices si
             LEFT JOIN customers c ON c.id = si.customer_id
             WHERE (si.invoice_number ILIKE $1 OR COALESCE(c.name, '') ILIKE $1)
               AND ($2 = 'all' OR si.status::text = $2)
               AND ($3 = '' OR si.created_at >= $3::timestamptz)
               AND ($4 = '' OR si.created_at <= ($4::date + interval '1 day'))
               AND (
                   $5 = 'all'
                   OR ($5 = 'credit' AND si.remaining_amount > 0)
                   OR ($5 IN ('cash', 'bank_transfer', 'card') AND EXISTS (
                       SELECT 1 FROM invoice_payments ip
                       JOIN payment_methods pm ON pm.id = ip.payment_method_id
                       WHERE ip.sales_invoice_id = si.id AND pm.code = $5
                   ))
               )",
            &[&search, &status, &from_date, &to_date, &payment_method],
        )
        .await
        .map_err(|e| format!("فشل حساب عدد الفواتير: {}", e))?;

    let total_count: i64 = count_row.get(0);

    let rows = client
        .query(
            "SELECT si.id, si.invoice_number, si.customer_id, c.name, si.status::text,
                    si.total_amount::text, si.paid_amount::text, si.remaining_amount::text,
                    COALESCE((
                        SELECT string_agg(DISTINCT pm.code, ' + ')
                        FROM invoice_payments ip
                        JOIN payment_methods pm ON pm.id = ip.payment_method_id
                        WHERE ip.sales_invoice_id = si.id
                    ), 'credit') AS payment_summary,
                    si.due_date::text, si.created_at::text
             FROM sales_invoices si
             LEFT JOIN customers c ON c.id = si.customer_id
             WHERE (si.invoice_number ILIKE $1 OR COALESCE(c.name, '') ILIKE $1)
               AND ($2 = 'all' OR si.status::text = $2)
               AND ($3 = '' OR si.created_at >= $3::timestamptz)
               AND ($4 = '' OR si.created_at <= ($4::date + interval '1 day'))
               AND (
                   $5 = 'all'
                   OR ($5 = 'credit' AND si.remaining_amount > 0)
                   OR ($5 IN ('cash', 'bank_transfer', 'card') AND EXISTS (
                       SELECT 1 FROM invoice_payments ip
                       JOIN payment_methods pm ON pm.id = ip.payment_method_id
                       WHERE ip.sales_invoice_id = si.id AND pm.code = $5
                   ))
               )
             ORDER BY si.id DESC
             LIMIT $6 OFFSET $7",
            &[&search, &status, &from_date, &to_date, &payment_method, &page_size, &offset],
        )
        .await
        .map_err(|e| format!("فشل جلب أرشيف فواتير البيع: {}", e))?;

    let items = rows
        .into_iter()
        .map(|r| SalesArchiveRowDto {
            id: r.get(0),
            invoice_number: r.get(1),
            customer_id: r.get(2),
            customer_name: r.get(3),
            status: r.get(4),
            total_amount: r.get(5),
            paid_amount: r.get(6),
            remaining_amount: r.get(7),
            payment_summary: r.get(8),
            due_date: r.get(9),
            created_at: r.get(10),
        })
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
    let client = connect_db().await?;
    let header = client
        .query_opt(
            "SELECT si.id, si.invoice_number, si.customer_id, c.name, si.status::text,
                    si.subtotal::text, si.discount_amount::text, si.total_amount::text,
                    si.paid_amount::text, si.remaining_amount::text, si.due_date::text,
                    si.notes, si.created_at::text
             FROM sales_invoices si
             LEFT JOIN customers c ON c.id = si.customer_id
             WHERE si.id = $1",
            &[&invoice_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة الفاتورة: {}", e))?
        .ok_or_else(|| "الفاتورة غير موجودة.".to_string())?;

    let item_rows = client
        .query(
            "SELECT sii.product_id,
                    CASE WHEN p.is_active THEN p.name ELSE p.name || ' (مؤرشف)' END,
                    sii.quantity::text, sii.unit_price::text, sii.line_total::text
             FROM sales_invoice_items sii
             JOIN products p ON p.id = sii.product_id
             WHERE sii.invoice_id = $1",
            &[&invoice_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة بنود الفاتورة: {}", e))?;

    let pay_rows = client
        .query(
            "SELECT pm.code, ip.amount::text, ip.reference_number
             FROM invoice_payments ip
             JOIN payment_methods pm ON pm.id = ip.payment_method_id
             WHERE ip.sales_invoice_id = $1",
            &[&invoice_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة مدفوعات الفاتورة: {}", e))?;

    Ok(SalesInvoiceDetailsDto {
        id: header.get(0),
        invoice_number: header.get(1),
        customer_id: header.get(2),
        customer_name: header.get(3),
        status: header.get(4),
        subtotal: header.get(5),
        discount_amount: header.get(6),
        total_amount: header.get(7),
        paid_amount: header.get(8),
        remaining_amount: header.get(9),
        due_date: header.get(10),
        notes: header.get(11),
        created_at: header.get(12),
        items: item_rows
            .into_iter()
            .map(|r| SalesInvoiceDetailItemDto {
                product_id: r.get(0),
                product_name: r.get(1),
                quantity: r.get(2),
                unit_price: r.get(3),
                line_total: r.get(4),
            })
            .collect(),
        payments: pay_rows
            .into_iter()
            .map(|r| SalesInvoiceDetailPaymentDto {
                payment_method_code: r.get(0),
                amount: r.get(1),
                reference_number: r.get(2),
            })
            .collect(),
    })
}

pub async fn get_operations_logs_db() -> Result<OperationsLogsDto, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let trn_rows = client
        .query(
            "SELECT id, expense_number, payment_method_code, amount::text, carrier_name, reference_number, notes, created_at::text
             FROM transport_expenses ORDER BY id DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب مصروفات النقل: {}", e))?;

    let dmg_rows = client
        .query(
            "SELECT di.id, di.record_number, di.product_id,
                    CASE WHEN p.is_active THEN p.name ELSE p.name || ' (مؤرشف)' END,
                    di.quantity::text, di.unit_cost::text, di.total_loss::text, di.reason, di.damaged_at::text
             FROM damaged_inventory di
             JOIN products p ON p.id = di.product_id
             ORDER BY di.id DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب سجل التالف: {}", e))?;

    Ok(OperationsLogsDto {
        transport_expenses: trn_rows
            .into_iter()
            .map(|r| TransportExpenseDto {
                id: r.get(0),
                expense_number: r.get(1),
                payment_method_code: r.get(2),
                amount: r.get(3),
                carrier_name: r.get(4),
                reference_number: r.get(5),
                notes: r.get(6),
                created_at: r.get(7),
            })
            .collect(),
        damaged_records: dmg_rows
            .into_iter()
            .map(|r| DamagedInventoryDto {
                id: r.get(0),
                record_number: r.get(1),
                product_id: r.get(2),
                product_name: r.get(3),
                quantity: r.get(4),
                unit_cost: r.get(5),
                total_loss: r.get(6),
                reason: r.get(7),
                damaged_at: r.get(8),
            })
            .collect(),
    })
}
