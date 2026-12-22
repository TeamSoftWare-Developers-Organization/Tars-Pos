use crate::db::{connect_db, ensure_accounting_schema};
use crate::financial_validator::compute_shift_cash_metrics;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyClosingSummary {
    pub daily_closing_id: i32,
    pub business_date: Option<String>,
    pub opening_cash_balance: String,
    pub cash_sales_inflow: String,
    pub cash_receipts_inflow: String,
    pub cash_expenses_outflow: String,
    pub transport_expenses_cash: String,
    pub sales_returns_cash: String,
    pub sales_returns_bank: String,
    /// الرصيد المتوقع فعلياً داخل درج الكاش فقط (دون التحويلات أو البطاقات)
    pub expected_cash_in_drawer: String,
    pub actual_cash_counted: Option<String>,
    pub cash_difference: Option<String>,
    /// إجمالي التحويلات البنكية (مبيعات + سندات قبض، مفصول تماماً عن درج الكاش)
    pub bank_transfer_total: String,
    pub bank_receipts_inflow: String,
    /// إجمالي مدفوعات البطاقات البنكية (مفصول تماماً عن درج الكاش)
    pub card_payments_total: String,
    pub total_non_cash: String,
    pub total_revenue_all_channels: String,
    pub status: String,
    pub opened_at: Option<String>,
    pub closed_at: Option<String>,
}

fn fmt_dec2(d: Decimal) -> String {
    format!("{:.2}", d.round_dp(2))
}

/// دالة حساب معادلة إغلاق اليومية وفصل الكاش عن التحويل والبطاقات بدقة عشرية
pub fn compute_closing_math(
    daily_closing_id: i32,
    opening_cash: Decimal,
    cash_sales: Decimal,
    cash_receipts: Decimal,
    cash_outflow: Decimal,
    bank_transfer_sales: Decimal,
    bank_receipts: Decimal,
    card_payments_total: Decimal,
    actual_cash_counted: Option<Decimal>,
    status: &str,
) -> DailyClosingSummary {
    let metrics = compute_shift_cash_metrics(
        opening_cash,
        cash_sales,
        cash_receipts,
        cash_outflow,
        actual_cash_counted,
    );
    let bank_transfer_total = (bank_transfer_sales + bank_receipts).round_dp(2);
    let total_non_cash = (bank_transfer_total + card_payments_total).round_dp(2);
    let total_revenue = (cash_sales + bank_transfer_sales + card_payments_total).round_dp(2);

    DailyClosingSummary {
        daily_closing_id,
        business_date: None,
        opening_cash_balance: fmt_dec2(opening_cash),
        cash_sales_inflow: fmt_dec2(cash_sales),
        cash_receipts_inflow: fmt_dec2(cash_receipts),
        cash_expenses_outflow: fmt_dec2(cash_outflow),
        transport_expenses_cash: "0.00".to_string(),
        sales_returns_cash: "0.00".to_string(),
        sales_returns_bank: "0.00".to_string(),
        expected_cash_in_drawer: fmt_dec2(metrics.expected_cash),
        actual_cash_counted: actual_cash_counted.map(fmt_dec2),
        cash_difference: metrics.cash_variance.map(fmt_dec2),
        bank_transfer_total: fmt_dec2(bank_transfer_total),
        bank_receipts_inflow: fmt_dec2(bank_receipts),
        card_payments_total: fmt_dec2(card_payments_total),
        total_non_cash: fmt_dec2(total_non_cash),
        total_revenue_all_channels: fmt_dec2(total_revenue),
        status: status.to_string(),
        opened_at: None,
        closed_at: None,
    }
}

/// قراءة بيانات الوردية من PostgreSQL وحساب إغلاق اليومية مع فصل الكاش عن التحويل البنكي
pub async fn calculate_daily_closing_db(
    daily_closing_id: i32,
    actual_cash_counted: Option<String>,
    persist_close: bool,
    closed_by_user_id: Option<i32>,
    notes: Option<String>,
) -> Result<DailyClosingSummary, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    // 1. جلب بيانات الوردية المفتوحة
    let shift_row = client
        .query_opt(
            "SELECT opening_cash_balance::text, status::text, opened_at::text, closed_at::text,
                    COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD'))
             FROM daily_closings WHERE id = $1",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في استعلام daily_closings: {}", e))?
        .ok_or_else(|| format!("لم يتم العثور على يومية بالمعرّف {}", daily_closing_id))?;

    let opening_str: String = shift_row.get(0);
    let current_status: String = shift_row.get(1);
    let opened_at: Option<String> = shift_row.get(2);
    let closed_at: Option<String> = shift_row.get(3);
    let business_date: Option<String> = shift_row.get(4);
    let opening_cash = Decimal::from_str(&opening_str).unwrap_or(dec!(0));

    // إذا كانت اليومية مفتوحة ويوجد سجل مفتوح مكرر آخر، وحّد الحركات عليها لمنع ضياع أي مبيعات
    if current_status == "open" {
        for tbl in [
            "sales_invoices",
            "treasury_transactions",
            "customer_receipts",
            "sales_returns",
            "transport_expenses",
            "journal_entries",
        ] {
            let sql = format!(
                "UPDATE {} SET daily_closing_id = $1 WHERE daily_closing_id IN (SELECT id FROM daily_closings WHERE status = 'open' AND id <> $1)",
                tbl
            );
            let _ = client.execute(&sql, &[&daily_closing_id]).await;
        }
        let _ = client
            .execute(
                "DELETE FROM daily_closings WHERE status = 'open' AND id <> $1",
                &[&daily_closing_id],
            )
            .await;
    }

    // 2. حساب مقبوضات فواتير المبيعات خلال اليومية (دون تكرار سندات القبض التي تُجمع في الخطوة 2.1)
    let payment_rows = client
        .query(
            "SELECT COALESCE(pm.code, CASE WHEN ta.type = 'cash_box' THEN 'cash' ELSE 'bank_transfer' END) AS code,
                    COALESCE(SUM(tt.amount), 0)::text
             FROM treasury_transactions tt
             JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
             LEFT JOIN payment_methods pm ON pm.id = tt.payment_method_id
             WHERE tt.daily_closing_id = $1
               AND tt.tx_type = 'inflow'
               AND tt.category = 'sales'
             GROUP BY 1",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في تجميع مقبوضات الوردية: {}", e))?;

    let mut cash_inflow = dec!(0);
    let mut bank_transfer_total = dec!(0);
    let mut card_payments_total = dec!(0);

    for row in payment_rows {
        let code: String = row.get(0);
        let sum_str: String = row.get(1);
        let amount = Decimal::from_str(&sum_str).unwrap_or(dec!(0));
        match code.as_str() {
            "cash" => cash_inflow += amount,
            "bank_transfer" => bank_transfer_total += amount,
            "card" => card_payments_total += amount,
            _ => {}
        }
    }

    // 2.05 تجميع إجمالي المبيعات والآجل من فواتير المبيعات الفعلية (باستثناء الملغاة فقط)
    let local_date_fallback = chrono::Local::now().format("%Y-%m-%d").to_string();
    let target_bdate = business_date.as_deref().unwrap_or(&local_date_fallback);
    let inv_agg_row = client
        .query_one(
            "SELECT COALESCE(SUM(total_amount), 0)::text,
                    COALESCE(SUM(remaining_amount), 0)::text
             FROM sales_invoices
             WHERE (daily_closing_id = $1 OR (daily_closing_id IS NULL AND to_char(created_at, 'YYYY-MM-DD') = $2))
               AND status::text != 'cancelled'",
            &[&daily_closing_id, &target_bdate],
        )
        .await
        .map_err(|e| format!("خطأ في تجميع فواتير المبيعات: {}", e))?;
    let invoices_total_sales =
        Decimal::from_str(&inv_agg_row.get::<_, String>(0)).unwrap_or(dec!(0));
    let credit_sales_total =
        Decimal::from_str(&inv_agg_row.get::<_, String>(1)).unwrap_or(dec!(0));

    // 2.1 حساب سندات قبض العملاء مفصولة (كاش للدرج vs تحويل بنكي)
    let receipt_rows = client
        .query(
            "SELECT pm.code, COALESCE(SUM(cr.amount), 0)::text
             FROM customer_receipts cr
             JOIN payment_methods pm ON pm.id = cr.payment_method_id
             WHERE cr.daily_closing_id = $1
             GROUP BY pm.code",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في تجميع سندات القبض: {}", e))?;

    let mut cash_receipts = dec!(0);
    let mut bank_receipts = dec!(0);

    for row in receipt_rows {
        let code: String = row.get(0);
        let sum_str: String = row.get(1);
        let amount = Decimal::from_str(&sum_str).unwrap_or(dec!(0));
        match code.as_str() {
            "cash" => cash_receipts += amount,
            "bank_transfer" => bank_receipts += amount,
            "card" => card_payments_total += amount,
            _ => {}
        }
    }

    // 2.2 حساب أثر مرتجعات المبيعات مفصولة (كاش vs تحويل بنكي)
    let return_rows = client
        .query(
            "SELECT refund_method, COALESCE(SUM(total_amount), 0)::text
             FROM sales_returns
             WHERE daily_closing_id = $1
             GROUP BY refund_method",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في تجميع مرتجعات المبيعات: {}", e))?;

    let mut sales_returns_cash = dec!(0);
    let mut sales_returns_bank = dec!(0);
    for row in return_rows {
        let method: String = row.get(0);
        let amt = Decimal::from_str(&row.get::<_, String>(1)).unwrap_or(dec!(0));
        match method.as_str() {
            "cash" => sales_returns_cash += amt,
            "bank_transfer" => sales_returns_bank += amt,
            _ => {}
        }
    }

    // 2.3 حساب مصروفات النقل النقدية خلال هذه الوردية
    let transport_row = client
        .query_one(
            "SELECT COALESCE(SUM(amount), 0)::text
             FROM transport_expenses
             WHERE daily_closing_id = $1 AND payment_method_code = 'cash'",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في تجميع مصروفات النقل النقدية: {}", e))?;
    let transport_expenses_cash =
        Decimal::from_str(&transport_row.get::<_, String>(0)).unwrap_or(dec!(0));

    // 3. حساب المصروفات/المسحوبات النقدية من خزينة الكاش فقط خلال هذه الوردية (دون تكرار المرتجعات أو النقل)
    let expense_row = client
        .query_one(
            "SELECT COALESCE(SUM(tt.amount), 0)::text
             FROM treasury_transactions tt
             JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
             WHERE tt.daily_closing_id = $1
               AND tt.tx_type = 'outflow'
               AND tt.category NOT IN ('sales_return', 'transport_expense')
               AND ta.type = 'cash_box'",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في حساب المصروفات النقدية: {}", e))?;

    let cash_outflow_str: String = expense_row.get(0);
    let pure_cash_expenses = Decimal::from_str(&cash_outflow_str).unwrap_or(dec!(0));
    let total_cash_outflow =
        (pure_cash_expenses + sales_returns_cash + transport_expenses_cash).round_dp(2);

    let counted_dec = match actual_cash_counted {
        Some(ref s) if !s.trim().is_empty() => Some(
            Decimal::from_str(s.trim())
                .map_err(|_| format!("قيمة جرد الكاش الفعلي غير صالحة: '{}'", s))?,
        ),
        _ => None,
    };

    let final_status = if persist_close {
        "closed"
    } else {
        &current_status
    };

    let mut summary = compute_closing_math(
        daily_closing_id,
        opening_cash,
        cash_inflow,
        cash_receipts,
        total_cash_outflow,
        bank_transfer_total,
        bank_receipts,
        card_payments_total,
        counted_dec,
        final_status,
    );
    let computed_all_channels = (cash_inflow + bank_transfer_total + card_payments_total + credit_sales_total).round_dp(2);
    summary.total_revenue_all_channels = invoices_total_sales.max(computed_all_channels).round_dp(2).to_string();
    summary.cash_expenses_outflow = pure_cash_expenses.round_dp(2).to_string();
    summary.transport_expenses_cash = transport_expenses_cash.round_dp(2).to_string();
    summary.sales_returns_cash = sales_returns_cash.round_dp(2).to_string();
    summary.sales_returns_bank = sales_returns_bank.round_dp(2).to_string();
    summary.opened_at = opened_at;
    summary.closed_at = closed_at;
    summary.business_date = business_date;

    // 4. حفظ وتقفيل اليومية في قاعدة البيانات إذا طُلب الإغلاق الرسمي
    if persist_close {
        if current_status == "closed" {
            return Err("هذه الوردية مغلقة بالفعل ولا يمكن إعادة إغلاقها.".to_string());
        }
        let counted_val = counted_dec.ok_or_else(|| {
            "يجب إدخال مبلغ الكاش الفعلي المعدود في الدرج (actualCashCounted) لإتمام إغلاق اليومية."
                .to_string()
        })?;
        let expected_dec = Decimal::from_str(&summary.expected_cash_in_drawer).unwrap_or(dec!(0));
        let diff_dec = (counted_val - expected_dec).round_dp(2);
        let total_sales_dec =
            Decimal::from_str(&summary.total_revenue_all_channels).unwrap_or(dec!(0));
        let total_bank_all = (bank_transfer_total + bank_receipts).round_dp(2);
        let total_returns_all = (sales_returns_cash + sales_returns_bank).round_dp(2);

        let closed_row = client
            .query_one(
                "UPDATE daily_closings
                 SET status = 'closed',
                     closed_by_user_id = $2,
                     expected_cash_total = $3,
                     actual_cash_counted = $4,
                     cash_difference = $5,
                     total_bank_transfers = $6,
                     total_card_payments = $7,
                     total_cash_receipts = $8,
                     total_bank_receipts = $9,
                     total_sales_returns = $10,
                     total_sales = $11,
                     total_expenses = $12,
                     notes = COALESCE($13, notes),
                     closed_at = NOW()
                 WHERE id = $1 AND status = 'open'
                 RETURNING closed_at::text",
                &[
                    &daily_closing_id,
                    &closed_by_user_id,
                    &expected_dec,
                    &counted_val,
                    &diff_dec,
                    &total_bank_all,
                    &card_payments_total,
                    &cash_receipts,
                    &bank_receipts,
                    &total_returns_all,
                    &total_sales_dec,
                    &pure_cash_expenses,
                    &notes,
                ],
            )
            .await
            .map_err(|e| format!("فشل تحديث سجل إغلاق اليومية: {}", e))?;
        summary.closed_at = closed_row.get(0);
    }

    Ok(summary)
}

/// جلب سجل إغلاقات اليوميات للطباعة والمراجعة بحسابات دقيقة ومحدّثة لكل القنوات
pub async fn get_daily_closing_history_db() -> Result<Vec<DailyClosingSummary>, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let rows = client
        .query(
            "SELECT id, actual_cash_counted::text,
                    COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD'))
             FROM daily_closings
             ORDER BY COALESCE(business_date, to_char(opened_at, 'YYYY-MM-DD')) DESC, id DESC LIMIT 30",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب سجل الإغلاقات اليومية: {}", e))?;

    let mut summaries = Vec::with_capacity(rows.len());
    for r in rows {
        let id: i32 = r.get(0);
        let stored_actual: Option<String> = r.get(1);
        let bdate: Option<String> = r.get(2);
        if let Ok(mut summary) =
            calculate_daily_closing_db(id, stored_actual, false, None, None).await
        {
            if summary.business_date.is_none() {
                summary.business_date = bdate;
            }
            summaries.push(summary);
        }
    }

    Ok(summaries)
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveDailyClosingSaleItem {
    pub id: i32,
    pub invoice_number: String,
    pub customer_name: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActiveDailyClosingSnapshot {
    pub daily_closing_id: i32,
    pub status: String, // "open" | "closed_today"
    pub opening_cash: String,
    pub cash_in: String,
    pub cash_out: String,
    pub expected_transfer: String,
    pub expected_credit: String,
    pub actual_cash_counted: Option<String>,
    pub closed_notes: Option<String>,
    pub total_sales_amount: String,
    pub invoices_count: usize,
    pub sales: Vec<ActiveDailyClosingSaleItem>,
}

async fn collect_closing_snapshot_for_id(
    client: &tokio_postgres::Client,
    daily_closing_id: i32,
    status_label: &str,
    opening_cash: Decimal,
    active_bdate: &str,
    actual_cash_counted: Option<String>,
    closed_notes: Option<String>,
) -> Result<ActiveDailyClosingSnapshot, String> {
    let inflow_rows = client
        .query(
            "SELECT COALESCE(pm.code, CASE WHEN ta.type = 'cash_box' THEN 'cash' ELSE 'bank_transfer' END) AS code,
                    COALESCE(SUM(tt.amount), 0)::text
             FROM treasury_transactions tt
             JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
             LEFT JOIN payment_methods pm ON pm.id = tt.payment_method_id
             WHERE tt.daily_closing_id = $1
               AND tt.tx_type = 'inflow'
             GROUP BY 1",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("فشل تجميع مقبوضات اليومية: {}", e))?;

    let mut cash_in = dec!(0);
    let mut expected_transfer = dec!(0);
    for row in inflow_rows {
        let code: String = row.get(0);
        let amt = Decimal::from_str(&row.get::<_, String>(1)).unwrap_or(dec!(0));
        if code == "cash" {
            cash_in += amt;
        } else {
            expected_transfer += amt;
        }
    }

    let outflow_row = client
        .query_one(
            "SELECT COALESCE(SUM(tt.amount), 0)::text
             FROM treasury_transactions tt
             JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
             WHERE tt.daily_closing_id = $1
               AND tt.tx_type = 'outflow'
               AND ta.type = 'cash_box'",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("فشل تجميع مصروفات الكاش لليومية: {}", e))?;
    let cash_out = Decimal::from_str(&outflow_row.get::<_, String>(0)).unwrap_or(dec!(0));

    let sale_rows = client
        .query(
            "SELECT si.id,
                    si.invoice_number,
                    COALESCE(c.name, 'عميل نقدي عام') AS customer_name,
                    si.total_amount::text,
                    si.paid_amount::text,
                    si.remaining_amount::text,
                    si.status::text,
                    si.created_at::text
             FROM sales_invoices si
             LEFT JOIN customers c ON c.id = si.customer_id
             WHERE (si.daily_closing_id = $1 OR (si.daily_closing_id IS NULL AND to_char(si.created_at, 'YYYY-MM-DD') = $2))
             ORDER BY si.id DESC",
            &[&daily_closing_id, &active_bdate],
        )
        .await
        .map_err(|e| format!("فشل جلب فواتير مبيعات اليومية: {}", e))?;

    let mut expected_credit = dec!(0);
    let mut total_sales_amount = dec!(0);
    let mut sales = Vec::with_capacity(sale_rows.len());

    for row in sale_rows {
        let total_str: String = row.get(3);
        let paid_str: String = row.get(4);
        let remaining_str: String = row.get(5);
        let status: String = row.get(6);

        let total_dec = Decimal::from_str(&total_str).unwrap_or(dec!(0));
        let paid_dec = Decimal::from_str(&paid_str).unwrap_or(dec!(0));
        let rem_dec = Decimal::from_str(&remaining_str).unwrap_or(dec!(0));

        if status != "cancelled" {
            total_sales_amount += total_dec;
            expected_credit += rem_dec;
        }

        sales.push(ActiveDailyClosingSaleItem {
            id: row.get(0),
            invoice_number: row.get(1),
            customer_name: row.get(2),
            total_amount: fmt_dec2(total_dec),
            paid_amount: fmt_dec2(paid_dec),
            remaining_amount: fmt_dec2(rem_dec),
            status,
            created_at: row.get(7),
        });
    }

    // في حال وجدت مبيعات مسجلة على اليومية بدون سجل حركة في treasury_transactions، استخدم المدفوع الفعلي للفواتير كحد أدنى
    if cash_in == dec!(0) && expected_transfer == dec!(0) && !sales.is_empty() {
        let paid_sum: Decimal = sales
            .iter()
            .filter(|s| s.status != "cancelled")
            .filter_map(|s| Decimal::from_str(&s.paid_amount).ok())
            .sum();
        if paid_sum > dec!(0) {
            cash_in = paid_sum;
        }
    }

    Ok(ActiveDailyClosingSnapshot {
        daily_closing_id,
        status: status_label.to_string(),
        opening_cash: fmt_dec2(opening_cash),
        cash_in: fmt_dec2(cash_in),
        cash_out: fmt_dec2(cash_out),
        expected_transfer: fmt_dec2(expected_transfer),
        expected_credit: fmt_dec2(expected_credit),
        actual_cash_counted: actual_cash_counted
            .and_then(|s| Decimal::from_str(&s).ok())
            .map(fmt_dec2),
        closed_notes,
        total_sales_amount: fmt_dec2(total_sales_amount),
        invoices_count: sales.len(),
        sales,
    })
}

/// جلب بيانات اليومية المفتوحة حالياً (أو آخر يومية مغلقة لليوم إذا لم تُسجل عمليات جديدة بعدها) مع توحيد أي سجلات مفتوحة مكررة
pub async fn get_active_daily_closing_snapshot_db() -> Result<ActiveDailyClosingSnapshot, String> {
    let client = connect_db().await?;
    ensure_accounting_schema(&client).await?;

    let local_today = chrono::Local::now().format("%Y-%m-%d").to_string();

    // 1. جلب اليومية المفتوحة (مع تفضيل السجل الذي يحتوي عمليات فعلية وتوحيد السجلات المفتوحة المكررة)
    let shift_row = match client
        .query_opt(
            "SELECT dc.id,
                    dc.opening_cash_balance::text,
                    COALESCE(dc.business_date, to_char(dc.opened_at, 'YYYY-MM-DD'))
             FROM daily_closings dc
             WHERE dc.status = 'open'
             ORDER BY (SELECT COUNT(*) FROM sales_invoices si WHERE si.daily_closing_id = dc.id) DESC,
                      (SELECT COUNT(*) FROM treasury_transactions tt WHERE tt.daily_closing_id = dc.id) DESC,
                      dc.id ASC
             LIMIT 1",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب اليومية المفتوحة: {}", e))?
    {
        Some(row) => row,
        None => client
            .query_one(
                "INSERT INTO daily_closings (business_date, opening_cash_balance, status)
                 VALUES ($1, 0.00, 'open')
                 RETURNING id, opening_cash_balance::text, business_date",
                &[&local_today],
            )
            .await
            .map_err(|e| format!("فشل إنشاء سجل يومية مفتوحة: {}", e))?,
    };

    let daily_closing_id: i32 = shift_row.get(0);
    let opening_cash_str: String = shift_row.get(1);
    let active_bdate: String = shift_row.get(2);
    let opening_cash = Decimal::from_str(&opening_cash_str).unwrap_or(dec!(0));

    // توحيد أي سجلات مفتوحة مكررة أخرى على نفس اليومية النشطة حتى لا تضيع أي عملية بيع أو خزينة
    for tbl in [
        "sales_invoices",
        "treasury_transactions",
        "customer_receipts",
        "sales_returns",
        "transport_expenses",
        "journal_entries",
    ] {
        let sql = format!(
            "UPDATE {} SET daily_closing_id = $1 WHERE daily_closing_id IN (SELECT id FROM daily_closings WHERE status = 'open' AND id <> $1)",
            tbl
        );
        let _ = client.execute(&sql, &[&daily_closing_id]).await;
    }
    let _ = client
        .execute(
            "DELETE FROM daily_closings WHERE status = 'open' AND id <> $1",
            &[&daily_closing_id],
        )
        .await;

    let open_snapshot = collect_closing_snapshot_for_id(
        &client,
        daily_closing_id,
        "open",
        opening_cash,
        &active_bdate,
        None,
        None,
    )
    .await?;

    // 2. إذا كانت اليومية المفتوحة الجديدة فارغة تماماً (0 مبيعات و0 حركات) ولكن المستخدم أغلق يومية اليوم بالفعل،
    // أعرض بيانات يومية اليوم المغلقة حتى تعمل طباعة التقرير بعد الاعتماد مباشرةً بدلاً من طباعة أصفار!
    let open_is_empty = open_snapshot.invoices_count == 0
        && open_snapshot.cash_in == "0.00"
        && open_snapshot.cash_out == "0.00"
        && open_snapshot.expected_transfer == "0.00";

    if open_is_empty {
        if let Some(closed_row) = client
            .query_opt(
                "SELECT dc.id,
                        dc.opening_cash_balance::text,
                        COALESCE(dc.business_date, to_char(dc.opened_at, 'YYYY-MM-DD')),
                        dc.actual_cash_counted::text,
                        dc.notes
                 FROM daily_closings dc
                 WHERE dc.status = 'closed'
                   AND (
                        COALESCE(dc.business_date, to_char(dc.opened_at, 'YYYY-MM-DD')) = $1
                        OR to_char(dc.closed_at, 'YYYY-MM-DD') = $1
                   )
                 ORDER BY dc.id DESC
                 LIMIT 1",
                &[&local_today],
            )
            .await
            .ok()
            .flatten()
        {
            let closed_id: i32 = closed_row.get(0);
            let closed_opening_str: String = closed_row.get(1);
            let closed_bdate: String = closed_row.get(2);
            let closed_actual: Option<String> = closed_row.get(3);
            let closed_notes: Option<String> = closed_row.get(4);
            let closed_opening = Decimal::from_str(&closed_opening_str).unwrap_or(dec!(0));

            if let Ok(closed_snapshot) = collect_closing_snapshot_for_id(
                &client,
                closed_id,
                "closed_today",
                closed_opening,
                &closed_bdate,
                closed_actual,
                closed_notes,
            )
            .await
            {
                if closed_snapshot.invoices_count > 0
                    || closed_snapshot.cash_in != "0.00"
                    || closed_snapshot.cash_out != "0.00"
                    || closed_snapshot.expected_transfer != "0.00"
                {
                    return Ok(closed_snapshot);
                }
            }
        }
    }

    Ok(open_snapshot)
}
