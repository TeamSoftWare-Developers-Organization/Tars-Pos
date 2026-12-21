use crate::db::{connect_db, ensure_accounting_schema};
use crate::financial_validator::{
    build_purchase_return_journal_lines, build_sales_return_journal_lines, parse_positive_decimal,
    validate_double_entry, validate_return_quantity, JournalLineSpec,
};
use chrono::Utc;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;
use tokio_postgres::Transaction;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnItemInput {
    pub product_id: i32,
    pub quantity: String,
    pub unit_price: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSalesReturnRequest {
    pub original_invoice_id: Option<i32>,
    pub customer_id: Option<i32>,
    pub warehouse_id: Option<i32>,
    pub daily_closing_id: Option<i32>,
    pub refund_method: String, // "cash" | "bank_transfer" | "credit_offset"
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub items: Vec<ReturnItemInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSalesReturnResult {
    pub return_id: i32,
    pub return_number: String,
    pub daily_closing_id: i32,
    pub journal_entry_id: i32,
    pub total_amount: String,
    pub refund_method: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseReturnRequest {
    pub original_purchase_id: Option<i32>,
    pub supplier_id: Option<i32>,
    pub warehouse_id: Option<i32>,
    pub settlement_method: String, // "cash" | "bank_transfer" | "supplier_offset"
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub items: Vec<ReturnItemInput>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseReturnResult {
    pub return_id: i32,
    pub return_number: String,
    pub journal_entry_id: i32,
    pub total_amount: String,
    pub settlement_method: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceForReturnDto {
    pub id: i32,
    pub invoice_number: String,
    pub party_id: Option<i32>,
    pub party_name: Option<String>,
    pub total_amount: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnRecordDto {
    pub id: i32,
    pub return_number: String,
    pub return_type: String, // "sales" | "purchase"
    pub party_name: Option<String>,
    pub method: String,
    pub total_amount: String,
    pub created_at: String,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierDto {
    pub id: i32,
    pub name: String,
    pub current_balance: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReturnsBootstrapData {
    pub sales_invoices: Vec<InvoiceForReturnDto>,
    pub purchase_invoices: Vec<InvoiceForReturnDto>,
    pub suppliers: Vec<SupplierDto>,
    pub recent_returns: Vec<ReturnRecordDto>,
}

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
            return Err("اليومية مغلقة ولا يمكن تسجيل مرتجع عليها.".to_string());
        }
        if bdate != today {
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً.",
                bdate, bdate
            ));
        }
        Ok(shift_id)
    } else if let Some(row) = tx
        .query_opt(
            "SELECT id, COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD')) FROM daily_closings WHERE status = 'open' ORDER BY id DESC LIMIT 1 FOR UPDATE",
            &[],
        )
        .await
        .map_err(|e| format!("خطأ في البحث عن اليومية النشطة: {}", e))?
    {
        let shift_id: i32 = row.get(0);
        let bdate: String = row.get(1);
        if bdate != today {
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً.",
                bdate, bdate
            ));
        }
        Ok(shift_id)
    } else {
        let created = tx
            .query_one(
                "INSERT INTO daily_closings (business_date, opening_cash_balance, status) VALUES ($1, 0.00, 'open'::shift_status) RETURNING id",
                &[&today],
            )
            .await
            .map_err(|e| format!("تعذر فتح يومية اليوم تلقائياً للمرتجع: {}", e))?;
        Ok(created.get(0))
    }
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
        .map_err(|e| format!("فشل إنشاء رأس قيد المرتجع: {}", e))?;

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
        .map_err(|e| format!("فشل حفظ سطر قيد المرتجع: {}", e))?;
    }

    Ok(journal_entry_id)
}

// ==========================================
// 1. مرتجع المبيعات (Sales Return)
// ==========================================

pub async fn create_sales_return_db(
    req: CreateSalesReturnRequest,
) -> Result<CreateSalesReturnResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن اعتماد مرتجع مبيعات بدون أصناف.".to_string());
    }
    if req.refund_method == "bank_transfer"
        && req
            .reference_number
            .as_ref()
            .map(|r| r.trim().is_empty())
            .unwrap_or(true)
    {
        return Err("مرتجع التحويل البنكي يتطلب إدخال رقم مرجع التحويل.".to_string());
    }

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة مرتجع المبيعات: {}", e))?;

    let shift_id = require_open_shift_tx(&tx, req.daily_closing_id).await?;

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

    struct ResolvedReturnItem {
        product_id: i32,
        product_name: String,
        product_type: String,
        quantity: Decimal,
        unit_cost: Decimal,
        unit_price: Decimal,
        line_total: Decimal,
    }

    let mut resolved = Vec::new();
    let mut total_amount = dec!(0);
    let mut total_cost = dec!(0);

    for item in &req.items {
        let qty = parse_positive_decimal(&item.quantity, "item.quantity")?;
        let unit_price = parse_positive_decimal(&item.unit_price, "item.unitPrice")?;

        let prod_row = tx
            .query_opt(
                "SELECT name, product_type::text, cost_price::text FROM products WHERE id = $1",
                &[&item.product_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود.", item.product_id))?;

        let product_name: String = prod_row.get(0);
        let product_type: String = prod_row.get(1);
        let cost_str: String = prod_row.get(2);
        let unit_cost = Decimal::from_str(&cost_str).unwrap_or(dec!(0));

        // التحقق من الكمية المتاحة للإرجاع إذا ارتبط المرتجع بفاتورة أصلية
        if let Some(orig_id) = req.original_invoice_id {
            let sold_row = tx
                .query_opt(
                    "SELECT COALESCE(SUM(quantity), 0)::text FROM sales_invoice_items WHERE invoice_id = $1 AND product_id = $2",
                    &[&orig_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في فحص الفاتورة الأصلية: {}", e))?;
            let orig_qty = sold_row
                .map(|r| Decimal::from_str(&r.get::<_, String>(0)).unwrap_or(dec!(0)))
                .unwrap_or(dec!(0));

            let ret_row = tx
                .query_one(
                    "SELECT COALESCE(SUM(sri.quantity), 0)::text
                     FROM sales_return_items sri
                     JOIN sales_returns sr ON sr.id = sri.sales_return_id
                     WHERE sr.original_invoice_id = $1 AND sri.product_id = $2",
                    &[&orig_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في فحص المرتجعات السابقة: {}", e))?;
            let already_ret = Decimal::from_str(&ret_row.get::<_, String>(0)).unwrap_or(dec!(0));

            validate_return_quantity(qty, already_ret, orig_qty, &product_name)?;
        }

        let line_total = (qty * unit_price).round_dp(2);
        total_amount += line_total;
        total_cost += (qty * unit_cost).round_dp(2);

        resolved.push(ResolvedReturnItem {
            product_id: item.product_id,
            product_name,
            product_type,
            quantity: qty.round_dp(3),
            unit_cost,
            unit_price,
            line_total,
        });
    }

    let total_amount = total_amount.round_dp(2);
    let total_cost = total_cost.round_dp(2);
    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let return_number = format!("SRET-{}", now_ts);

    let ret_row = tx
        .query_one(
            "INSERT INTO sales_returns
             (return_number, original_invoice_id, customer_id, warehouse_id, daily_closing_id, refund_method, total_amount, reference_number, notes, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
             RETURNING id",
            &[
                &return_number,
                &req.original_invoice_id,
                &req.customer_id,
                &warehouse_id,
                &shift_id,
                &req.refund_method,
                &total_amount,
                &req.reference_number,
                &req.notes,
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ مرتجع المبيعات: {}", e))?;

    let return_id: i32 = ret_row.get(0);

    // إعادة المخزون وتسجيل حركات return_in
    for item in &resolved {
        tx.execute(
            "INSERT INTO sales_return_items
             (sales_return_id, product_id, quantity, unit_cost, unit_price, line_total)
             VALUES ($1, $2, $3, $4, $5, $6)",
            &[
                &return_id,
                &item.product_id,
                &item.quantity,
                &item.unit_cost,
                &item.unit_price,
                &item.line_total,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ بند مرتجع المبيعات: {}", e))?;

        if item.product_type != "service" {
            let stock_row = tx
                .query_opt(
                    "SELECT id, quantity::text FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE",
                    &[&warehouse_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?;

            let new_qty = if let Some(row) = stock_row {
                let stock_id: i32 = row.get(0);
                let cur = Decimal::from_str(&row.get::<_, String>(1)).unwrap_or(dec!(0));
                let updated = (cur + item.quantity).round_dp(3);
                tx.execute(
                    "UPDATE warehouse_stock SET quantity = $2, updated_at = NOW() WHERE id = $1",
                    &[&stock_id, &updated],
                )
                .await
                .map_err(|e| format!("فشل تحديث المخزون: {}", e))?;
                updated
            } else {
                tx.execute(
                    "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) VALUES ($1, $2, $3)",
                    &[&warehouse_id, &item.product_id, &item.quantity],
                )
                .await
                .map_err(|e| format!("فشل إضافة رصيد مخزون للمرتجع: {}", e))?;
                item.quantity
            };

            tx.execute(
                "INSERT INTO stock_movements
                 (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes, created_by_user_id)
                 VALUES ($1, $2, 'return_in'::stock_movement_type, $3, $4, 'sales_return', $5, $6, $7)",
                &[
                    &warehouse_id,
                    &item.product_id,
                    &item.quantity,
                    &new_qty,
                    &return_id,
                    &format!("مرتجع مبيعات {} ({})", return_number, item.product_name),
                    &req.created_by_user_id,
                ],
            )
            .await
            .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
        }
    }

    // تسوية الدفع (صرف كاش/تحويل من الخزينة أو تخفيض دين العميل)
    if req.refund_method == "credit_offset" {
        let customer_id = req.customer_id.ok_or_else(|| {
            "تسوية المرتجع من رصيد العميل تتطلب تحديد العميل.".to_string()
        })?;
        let cust_row = tx
            .query_opt(
                "SELECT current_debt::text FROM customers WHERE id = $1 FOR UPDATE",
                &[&customer_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة دين العميل: {}", e))?
            .ok_or_else(|| "العميل غير موجود.".to_string())?;
        let cur_debt = Decimal::from_str(&cust_row.get::<_, String>(0)).unwrap_or(dec!(0));
        let new_debt = (cur_debt - total_amount).max(dec!(0)).round_dp(2);
        tx.execute(
            "UPDATE customers SET current_debt = $2 WHERE id = $1",
            &[&customer_id, &new_debt],
        )
        .await
        .map_err(|e| format!("فشل تحديث رصيد العميل: {}", e))?;
    } else {
        let pm_row = tx
            .query_opt(
                "SELECT pm.id, pm.treasury_account_id, ta.balance::text
                 FROM payment_methods pm
                 JOIN treasury_accounts ta ON ta.id = pm.treasury_account_id
                 WHERE pm.code = $1 AND pm.is_active = true
                 FOR UPDATE OF ta",
                &[&req.refund_method],
            )
            .await
            .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير مفعلة.", req.refund_method))?;

        let payment_method_id: i32 = pm_row.get(0);
        let treasury_account_id: i32 = pm_row.get(1);
        let cur_bal = Decimal::from_str(&pm_row.get::<_, String>(2)).unwrap_or(dec!(0));
        let new_bal = (cur_bal - total_amount).round_dp(2);

        tx.execute(
            "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
            &[&treasury_account_id, &new_bal],
        )
        .await
        .map_err(|e| format!("فشل خصم مبلغ المرتجع من الخزينة: {}", e))?;

        tx.execute(
            "INSERT INTO treasury_transactions
             (treasury_account_id, payment_method_id, daily_closing_id, tx_type, category, amount, balance_after, reference_type, reference_id, external_ref_number, description, created_by_user_id)
             VALUES ($1, $2, $3, 'outflow'::treasury_tx_type, 'sales_return', $4, $5, 'sales_return', $6, $7, $8, $9)",
            &[
                &treasury_account_id,
                &payment_method_id,
                &shift_id,
                &total_amount,
                &new_bal,
                &return_id,
                &req.reference_number,
                &format!("رد مبلغ مرتجع مبيعات {}", return_number),
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة لمرتجع المبيعات: {}", e))?;
    }

    let je_number = format!("JE-SRET-{}", now_ts);
    let journal_lines = build_sales_return_journal_lines(
        &return_number,
        &req.refund_method,
        total_amount,
        total_cost,
    )?;
    let journal_entry_id = post_journal_entry_tx(
        &tx,
        &je_number,
        "sales_return",
        return_id,
        Some(shift_id),
        &format!("قيد مرتجع مبيعات {}", return_number),
        req.created_by_user_id,
        &journal_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد مرتجع المبيعات: {}", e))?;

    Ok(CreateSalesReturnResult {
        return_id,
        return_number,
        daily_closing_id: shift_id,
        journal_entry_id,
        total_amount: total_amount.to_string(),
        refund_method: req.refund_method,
    })
}

// ==========================================
// 2. مرتجع المشتريات (Purchase Return)
// ==========================================

pub async fn create_purchase_return_db(
    req: CreatePurchaseReturnRequest,
) -> Result<CreatePurchaseReturnResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن اعتماد مرتجع مشتريات بدون أصناف.".to_string());
    }

    let mut client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("فشل بدء معاملة مرتجع المشتريات: {}", e))?;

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

    struct ResolvedPurchaseRet {
        product_id: i32,
        product_name: String,
        quantity: Decimal,
        unit_cost: Decimal,
        line_total: Decimal,
    }

    let mut resolved = Vec::new();
    let mut total_amount = dec!(0);

    for item in &req.items {
        let qty = parse_positive_decimal(&item.quantity, "item.quantity")?;
        let unit_cost = parse_positive_decimal(&item.unit_price, "item.unitCost")?;

        let prod_row = tx
            .query_opt(
                "SELECT name FROM products WHERE id = $1",
                &[&item.product_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود.", item.product_id))?;

        let product_name: String = prod_row.get(0);

        if let Some(orig_id) = req.original_purchase_id {
            let pur_row = tx
                .query_opt(
                    "SELECT COALESCE(SUM(quantity), 0)::text FROM purchase_invoice_items WHERE purchase_invoice_id = $1 AND product_id = $2",
                    &[&orig_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في فحص فاتورة الشراء الأصلية: {}", e))?;
            let orig_qty = pur_row
                .map(|r| Decimal::from_str(&r.get::<_, String>(0)).unwrap_or(dec!(0)))
                .unwrap_or(dec!(0));

            let ret_row = tx
                .query_one(
                    "SELECT COALESCE(SUM(pri.quantity), 0)::text
                     FROM purchase_return_items pri
                     JOIN purchase_returns pr ON pr.id = pri.purchase_return_id
                     WHERE pr.original_purchase_id = $1 AND pri.product_id = $2",
                    &[&orig_id, &item.product_id],
                )
                .await
                .map_err(|e| format!("خطأ في فحص مرتجعات الشراء السابقة: {}", e))?;
            let already_ret = Decimal::from_str(&ret_row.get::<_, String>(0)).unwrap_or(dec!(0));

            validate_return_quantity(qty, already_ret, orig_qty, &product_name)?;
        }

        let line_total = (qty * unit_cost).round_dp(2);
        total_amount += line_total;

        resolved.push(ResolvedPurchaseRet {
            product_id: item.product_id,
            product_name,
            quantity: qty.round_dp(3),
            unit_cost,
            line_total,
        });
    }

    let total_amount = total_amount.round_dp(2);
    let now_ts = Utc::now().format("%Y%m%d%H%M%S%3f").to_string();
    let return_number = format!("PRET-{}", now_ts);

    let ret_row = tx
        .query_one(
            "INSERT INTO purchase_returns
             (return_number, original_purchase_id, supplier_id, warehouse_id, settlement_method, total_amount, reference_number, notes, created_by_user_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
             RETURNING id",
            &[
                &return_number,
                &req.original_purchase_id,
                &req.supplier_id,
                &warehouse_id,
                &req.settlement_method,
                &total_amount,
                &req.reference_number,
                &req.notes,
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ مرتجع المشتريات: {}", e))?;

    let return_id: i32 = ret_row.get(0);

    for item in &resolved {
        tx.execute(
            "INSERT INTO purchase_return_items
             (purchase_return_id, product_id, quantity, unit_cost, line_total)
             VALUES ($1, $2, $3, $4, $5)",
            &[
                &return_id,
                &item.product_id,
                &item.quantity,
                &item.unit_cost,
                &item.line_total,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ بند مرتجع المشتريات: {}", e))?;

        let stock_row = tx
            .query_opt(
                "SELECT id, quantity::text FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2 FOR UPDATE",
                &[&warehouse_id, &item.product_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?
            .ok_or_else(|| format!("لا يوجد رصيد مخزني للصنف '{}'.", item.product_name))?;

        let stock_id: i32 = stock_row.get(0);
        let cur = Decimal::from_str(&stock_row.get::<_, String>(1)).unwrap_or(dec!(0));
        let new_qty = (cur - item.quantity).round_dp(3);
        if new_qty < dec!(0) {
            return Err(format!(
                "رصيد المخزون غير كافٍ لإرجاع '{}' للمورد (المتاح: {}).",
                item.product_name, cur
            ));
        }

        tx.execute(
            "UPDATE warehouse_stock SET quantity = $2, updated_at = NOW() WHERE id = $1",
            &[&stock_id, &new_qty],
        )
        .await
        .map_err(|e| format!("فشل خصم المخزون لمرتجع الشراء: {}", e))?;

        let qty_change = -item.quantity;
        tx.execute(
            "INSERT INTO stock_movements
             (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes, created_by_user_id)
             VALUES ($1, $2, 'return_out'::stock_movement_type, $3, $4, 'purchase_return', $5, $6, $7)",
            &[
                &warehouse_id,
                &item.product_id,
                &qty_change,
                &new_qty,
                &return_id,
                &format!("مرتجع مشتريات {} ({})", return_number, item.product_name),
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if req.settlement_method == "supplier_offset" {
        let supplier_id = req.supplier_id.ok_or_else(|| {
            "تسوية مرتجع المشتريات من حساب المورد تتطلب تحديد المورد.".to_string()
        })?;
        let sup_row = tx
            .query_opt(
                "SELECT current_balance::text FROM suppliers WHERE id = $1 FOR UPDATE",
                &[&supplier_id],
            )
            .await
            .map_err(|e| format!("خطأ في قراءة رصيد المورد: {}", e))?
            .ok_or_else(|| "المورد غير موجود.".to_string())?;
        let cur_bal = Decimal::from_str(&sup_row.get::<_, String>(0)).unwrap_or(dec!(0));
        let new_bal = (cur_bal - total_amount).max(dec!(0)).round_dp(2);
        tx.execute(
            "UPDATE suppliers SET current_balance = $2 WHERE id = $1",
            &[&supplier_id, &new_bal],
        )
        .await
        .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
    } else {
        let pm_row = tx
            .query_opt(
                "SELECT pm.id, pm.treasury_account_id, ta.balance::text
                 FROM payment_methods pm
                 JOIN treasury_accounts ta ON ta.id = pm.treasury_account_id
                 WHERE pm.code = $1 AND pm.is_active = true
                 FOR UPDATE OF ta",
                &[&req.settlement_method],
            )
            .await
            .map_err(|e| format!("خطأ في جلب طريقة التسوية: {}", e))?
            .ok_or_else(|| format!("طريقة التسوية '{}' غير مفعلة.", req.settlement_method))?;

        let payment_method_id: i32 = pm_row.get(0);
        let treasury_account_id: i32 = pm_row.get(1);
        let cur_bal = Decimal::from_str(&pm_row.get::<_, String>(2)).unwrap_or(dec!(0));
        let new_bal = (cur_bal + total_amount).round_dp(2);

        tx.execute(
            "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
            &[&treasury_account_id, &new_bal],
        )
        .await
        .map_err(|e| format!("فشل إضافة استرداد المشتريات للخزينة: {}", e))?;

        tx.execute(
            "INSERT INTO treasury_transactions
             (treasury_account_id, payment_method_id, tx_type, category, amount, balance_after, reference_type, reference_id, external_ref_number, description, created_by_user_id)
             VALUES ($1, $2, 'inflow'::treasury_tx_type, 'purchase_return', $3, $4, 'purchase_return', $5, $6, $7, $8)",
            &[
                &treasury_account_id,
                &payment_method_id,
                &total_amount,
                &new_bal,
                &return_id,
                &req.reference_number,
                &format!("استرداد نقدي لمرتجع مشتريات {}", return_number),
                &req.created_by_user_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة لمرتجع المشتريات: {}", e))?;
    }

    let je_number = format!("JE-PRET-{}", now_ts);
    let journal_lines = build_purchase_return_journal_lines(
        &return_number,
        &req.settlement_method,
        total_amount,
    )?;
    let journal_entry_id = post_journal_entry_tx(
        &tx,
        &je_number,
        "purchase_return",
        return_id,
        None,
        &format!("قيد مرتجع مشتريات {}", return_number),
        req.created_by_user_id,
        &journal_lines,
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("فشل اعتماد مرتجع المشتريات: {}", e))?;

    Ok(CreatePurchaseReturnResult {
        return_id,
        return_number,
        journal_entry_id,
        total_amount: total_amount.to_string(),
        settlement_method: req.settlement_method,
    })
}

pub async fn get_returns_bootstrap_data_db() -> Result<ReturnsBootstrapData, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let sales_rows = client
        .query(
            "SELECT si.id, si.invoice_number, si.customer_id, c.name, si.total_amount::text, si.created_at::text
             FROM sales_invoices si
             LEFT JOIN customers c ON c.id = si.customer_id
             WHERE si.status != 'cancelled'
             ORDER BY si.id DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب فواتير المبيعات: {}", e))?;

    let purchase_rows = client
        .query(
            "SELECT pi.id, pi.invoice_number, pi.supplier_id, s.name, pi.total_amount::text, pi.created_at::text
             FROM purchase_invoices pi
             LEFT JOIN suppliers s ON s.id = pi.supplier_id
             WHERE pi.status != 'cancelled'
             ORDER BY pi.id DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب فواتير المشتريات: {}", e))?;

    let supplier_rows = client
        .query(
            "SELECT id, name, current_balance::text FROM suppliers WHERE is_active = true ORDER BY name ASC",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب الموردين: {}", e))?;

    let recent_rows = client
        .query(
            "SELECT * FROM (
                SELECT sr.id, sr.return_number, 'sales' AS return_type, c.name AS party_name,
                       sr.refund_method AS method, sr.total_amount::text, sr.created_at::text, sr.notes
                FROM sales_returns sr
                LEFT JOIN customers c ON c.id = sr.customer_id
                UNION ALL
                SELECT pr.id, pr.return_number, 'purchase' AS return_type, s.name AS party_name,
                       pr.settlement_method AS method, pr.total_amount::text, pr.created_at::text, pr.notes
                FROM purchase_returns pr
                LEFT JOIN suppliers s ON s.id = pr.supplier_id
            ) r
            ORDER BY created_at DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب سجل المرتجعات: {}", e))?;

    Ok(ReturnsBootstrapData {
        sales_invoices: sales_rows
            .into_iter()
            .map(|r| InvoiceForReturnDto {
                id: r.get(0),
                invoice_number: r.get(1),
                party_id: r.get(2),
                party_name: r.get(3),
                total_amount: r.get(4),
                created_at: r.get(5),
            })
            .collect(),
        purchase_invoices: purchase_rows
            .into_iter()
            .map(|r| InvoiceForReturnDto {
                id: r.get(0),
                invoice_number: r.get(1),
                party_id: r.get(2),
                party_name: r.get(3),
                total_amount: r.get(4),
                created_at: r.get(5),
            })
            .collect(),
        suppliers: supplier_rows
            .into_iter()
            .map(|r| SupplierDto {
                id: r.get(0),
                name: r.get(1),
                current_balance: r.get(2),
            })
            .collect(),
        recent_returns: recent_rows
            .into_iter()
            .map(|r| ReturnRecordDto {
                id: r.get(0),
                return_number: r.get(1),
                return_type: r.get(2),
                party_name: r.get(3),
                method: r.get(4),
                total_amount: r.get(5),
                created_at: r.get(6),
                notes: r.get(7),
            })
            .collect(),
    })
}
