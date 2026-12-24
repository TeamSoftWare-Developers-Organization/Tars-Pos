use crate::db::{connect_sea_orm, ensure_accounting_schema_sea};
use crate::entities::daily_closings::{self, ShiftStatus};
use crate::entities::{
    customer_receipts, sales_invoices, sales_returns, transport_expenses, treasury_transactions,
};
use crate::financial_validator::compute_shift_cash_metrics;
use chrono::Local;
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, DatabaseBackend, DatabaseConnection,
    EntityTrait, FromQueryResult, QueryFilter, QueryOrder, QuerySelect, Set, Statement,
};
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

#[derive(Debug, FromQueryResult)]
struct CodeAmountAgg {
    code: String,
    total: String,
}

#[derive(Debug, FromQueryResult)]
struct SingleAmountAgg {
    total: String,
}

#[derive(Debug, FromQueryResult)]
struct InvoiceSalesAgg {
    total_sales: String,
    credit_sales: String,
}

#[derive(Debug, FromQueryResult)]
struct SaleItemRow {
    id: i32,
    invoice_number: String,
    customer_name: String,
    total_amount: String,
    paid_amount: String,
    remaining_amount: String,
    status: String,
    created_at: String,
}

fn fmt_dec2(d: Decimal) -> String {
    format!("{:.2}", d.round_dp(2))
}

fn fmt_naive_dt(dt: chrono::NaiveDateTime) -> String {
    dt.format("%Y-%m-%d %H:%M:%S").to_string()
}

/// التحقق عبر SeaORM مما إذا كانت اليومية تحتوي فعلياً على أي حركة (مبيعات، خزينة، سندات قبض، مرتجعات، أو مصروفات نقل)
pub(crate) async fn daily_closing_has_activity<C: ConnectionTrait>(
    db: &C,
    daily_closing_id: i32,
) -> bool {
    let has_sales = sales_invoices::Entity::find()
        .filter(sales_invoices::Column::DailyClosingId.eq(daily_closing_id))
        .one(db)
        .await
        .ok()
        .flatten()
        .is_some();
    if has_sales {
        return true;
    }

    let has_treasury = treasury_transactions::Entity::find()
        .filter(treasury_transactions::Column::DailyClosingId.eq(daily_closing_id))
        .one(db)
        .await
        .ok()
        .flatten()
        .is_some();
    if has_treasury {
        return true;
    }

    let has_receipts = customer_receipts::Entity::find()
        .filter(customer_receipts::Column::DailyClosingId.eq(daily_closing_id))
        .one(db)
        .await
        .ok()
        .flatten()
        .is_some();
    if has_receipts {
        return true;
    }

    let has_returns = sales_returns::Entity::find()
        .filter(sales_returns::Column::DailyClosingId.eq(daily_closing_id))
        .one(db)
        .await
        .ok()
        .flatten()
        .is_some();
    if has_returns {
        return true;
    }

    transport_expenses::Entity::find()
        .filter(transport_expenses::Column::DailyClosingId.eq(daily_closing_id))
        .one(db)
        .await
        .ok()
        .flatten()
        .is_some()
}

/// توحيد أي يوميات مفتوحة مكررة على اليومية النشطة عبر SeaORM لمنع ضياع أي مبيعات أو حركات
async fn consolidate_duplicate_open_closings(
    db: &DatabaseConnection,
    keep_id: i32,
) {
    let other_open_ids: Vec<i32> = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .filter(daily_closings::Column::Id.ne(keep_id))
        .all(db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|m| m.id)
        .collect();

    if other_open_ids.is_empty() {
        return;
    }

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
        let _ = db
            .execute(Statement::from_sql_and_values(
                DatabaseBackend::Postgres,
                sql,
                [keep_id.into()],
            ))
            .await;
    }

    let _ = daily_closings::Entity::delete_many()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .filter(daily_closings::Column::Id.ne(keep_id))
        .exec(db)
        .await;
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

/// قراءة بيانات اليومية من PostgreSQL عبر SeaORM وحساب إغلاق اليومية مع فصل الكاش عن التحويل البنكي
pub async fn calculate_daily_closing_db(
    daily_closing_id: i32,
    actual_cash_counted: Option<String>,
    persist_close: bool,
    closed_by_user_id: Option<i32>,
    notes: Option<String>,
) -> Result<DailyClosingSummary, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    // 1. جلب بيانات اليومية عبر SeaORM Entity
    let shift_model = daily_closings::Entity::find_by_id(daily_closing_id)
        .one(&db)
        .await
        .map_err(|e| format!("خطأ في استعلام daily_closings: {}", e))?
        .ok_or_else(|| format!("لم يتم العثور على يومية بالمعرّف {}", daily_closing_id))?;

    let opening_cash = shift_model.opening_cash_balance;
    let current_status = shift_model.status.clone();
    let opened_at = Some(fmt_naive_dt(shift_model.opened_at));
    let closed_at = shift_model.closed_at.map(fmt_naive_dt);
    let business_date = Some(
        shift_model
            .business_date
            .clone()
            .unwrap_or_else(|| shift_model.opened_at.format("%Y-%m-%d").to_string()),
    );

    if current_status == ShiftStatus::Open {
        consolidate_duplicate_open_closings(&db, daily_closing_id).await;
    }

    // 2. حساب مقبوضات فواتير المبيعات خلال اليومية
    let payment_rows = CodeAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(pm.code, CASE WHEN ta.type = 'cash_box' THEN 'cash' ELSE 'bank_transfer' END) AS code,
                COALESCE(SUM(tt.amount), 0)::text AS total
         FROM treasury_transactions tt
         JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
         LEFT JOIN payment_methods pm ON pm.id = tt.payment_method_id
         WHERE tt.daily_closing_id = $1
           AND tt.tx_type = 'inflow'
           AND tt.category = 'sales'
         GROUP BY 1",
        [daily_closing_id.into()],
    ))
    .all(&db)
    .await
    .map_err(|e| format!("خطأ في تجميع مقبوضات اليومية: {}", e))?;

    let mut cash_inflow = dec!(0);
    let mut bank_transfer_total = dec!(0);
    let mut card_payments_total = dec!(0);

    for row in payment_rows {
        let amount = Decimal::from_str(&row.total).unwrap_or(dec!(0));
        match row.code.as_str() {
            "cash" => cash_inflow += amount,
            "bank_transfer" => bank_transfer_total += amount,
            "card" => card_payments_total += amount,
            _ => {}
        }
    }

    // 2.05 تجميع إجمالي المبيعات والآجل من فواتير المبيعات الفعلية
    let local_date_fallback = Local::now().format("%Y-%m-%d").to_string();
    let target_bdate = business_date
        .as_deref()
        .unwrap_or(&local_date_fallback)
        .to_string();

    let inv_agg = InvoiceSalesAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(SUM(total_amount), 0)::text AS total_sales,
                COALESCE(SUM(remaining_amount), 0)::text AS credit_sales
         FROM sales_invoices
         WHERE (daily_closing_id = $1 OR (daily_closing_id IS NULL AND to_char(created_at, 'YYYY-MM-DD') = $2))
           AND status::text != 'cancelled'",
        [daily_closing_id.into(), target_bdate.into()],
    ))
    .one(&db)
    .await
    .map_err(|e| format!("خطأ في تجميع فواتير المبيعات: {}", e))?;

    let invoices_total_sales = inv_agg
        .as_ref()
        .and_then(|r| Decimal::from_str(&r.total_sales).ok())
        .unwrap_or(dec!(0));
    let credit_sales_total = inv_agg
        .as_ref()
        .and_then(|r| Decimal::from_str(&r.credit_sales).ok())
        .unwrap_or(dec!(0));

    // 2.1 حساب سندات قبض العملاء مفصولة
    let receipt_rows = CodeAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT pm.code AS code, COALESCE(SUM(cr.amount), 0)::text AS total
         FROM customer_receipts cr
         JOIN payment_methods pm ON pm.id = cr.payment_method_id
         WHERE cr.daily_closing_id = $1
         GROUP BY pm.code",
        [daily_closing_id.into()],
    ))
    .all(&db)
    .await
    .map_err(|e| format!("خطأ في تجميع سندات القبض: {}", e))?;

    let mut cash_receipts = dec!(0);
    let mut bank_receipts = dec!(0);
    for row in receipt_rows {
        let amount = Decimal::from_str(&row.total).unwrap_or(dec!(0));
        match row.code.as_str() {
            "cash" => cash_receipts += amount,
            "bank_transfer" => bank_receipts += amount,
            "card" => card_payments_total += amount,
            _ => {}
        }
    }

    // 2.2 حساب أثر مرتجعات المبيعات مفصولة
    let return_rows = CodeAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT refund_method AS code, COALESCE(SUM(total_amount), 0)::text AS total
         FROM sales_returns
         WHERE daily_closing_id = $1
         GROUP BY refund_method",
        [daily_closing_id.into()],
    ))
    .all(&db)
    .await
    .map_err(|e| format!("خطأ في تجميع مرتجعات المبيعات: {}", e))?;

    let mut sales_returns_cash = dec!(0);
    let mut sales_returns_bank = dec!(0);
    for row in return_rows {
        let amt = Decimal::from_str(&row.total).unwrap_or(dec!(0));
        match row.code.as_str() {
            "cash" => sales_returns_cash += amt,
            "bank_transfer" => sales_returns_bank += amt,
            _ => {}
        }
    }

    // 2.3 حساب مصروفات النقل النقدية
    let transport_agg = SingleAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(SUM(amount), 0)::text AS total
         FROM transport_expenses
         WHERE daily_closing_id = $1 AND payment_method_code = 'cash'",
        [daily_closing_id.into()],
    ))
    .one(&db)
    .await
    .map_err(|e| format!("خطأ في تجميع مصروفات النقل النقدية: {}", e))?;
    let transport_expenses_cash = transport_agg
        .and_then(|r| Decimal::from_str(&r.total).ok())
        .unwrap_or(dec!(0));

    // 3. حساب المصروفات/المسحوبات النقدية من خزينة الكاش فقط
    let expense_agg = SingleAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(SUM(tt.amount), 0)::text AS total
         FROM treasury_transactions tt
         JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
         WHERE tt.daily_closing_id = $1
           AND tt.tx_type = 'outflow'
           AND tt.category NOT IN ('sales_return', 'transport_expense')
           AND ta.type = 'cash_box'",
        [daily_closing_id.into()],
    ))
    .one(&db)
    .await
    .map_err(|e| format!("خطأ في حساب المصروفات النقدية: {}", e))?;

    let pure_cash_expenses = expense_agg
        .and_then(|r| Decimal::from_str(&r.total).ok())
        .unwrap_or(dec!(0));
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
        current_status.as_str()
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
    let computed_all_channels =
        (cash_inflow + bank_transfer_total + card_payments_total + credit_sales_total).round_dp(2);
    summary.total_revenue_all_channels = invoices_total_sales
        .max(computed_all_channels)
        .round_dp(2)
        .to_string();
    summary.cash_expenses_outflow = pure_cash_expenses.round_dp(2).to_string();
    summary.transport_expenses_cash = transport_expenses_cash.round_dp(2).to_string();
    summary.sales_returns_cash = sales_returns_cash.round_dp(2).to_string();
    summary.sales_returns_bank = sales_returns_bank.round_dp(2).to_string();
    summary.opened_at = opened_at;
    summary.closed_at = closed_at;
    summary.business_date = business_date;

    // 4. حفظ وتقفيل اليومية في قاعدة البيانات عبر SeaORM ActiveModel
    if persist_close {
        if current_status == ShiftStatus::Closed {
            return Err("هذه اليومية مغلقة بالفعل ولا يمكن إعادة إغلاقها.".to_string());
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
        let now_naive = Local::now().naive_local();

        let existing_notes = shift_model.notes.clone();
        let mut active: daily_closings::ActiveModel = shift_model.into();
        active.status = Set(ShiftStatus::Closed);
        active.closed_by_user_id = Set(closed_by_user_id);
        active.expected_cash_total = Set(expected_dec);
        active.actual_cash_counted = Set(Some(counted_val));
        active.cash_difference = Set(diff_dec);
        active.total_bank_transfers = Set(total_bank_all);
        active.total_card_payments = Set(card_payments_total);
        active.total_cash_receipts = Set(cash_receipts);
        active.total_bank_receipts = Set(bank_receipts);
        active.total_sales_returns = Set(total_returns_all);
        active.total_sales = Set(total_sales_dec);
        active.total_expenses = Set(pure_cash_expenses);
        active.notes = Set(notes.or(existing_notes));
        active.closed_at = Set(Some(now_naive));

        let updated = active
            .update(&db)
            .await
            .map_err(|e| format!("فشل تحديث سجل إغلاق اليومية: {}", e))?;
        summary.closed_at = updated.closed_at.map(fmt_naive_dt);
    }

    Ok(summary)
}

/// جلب سجل إغلاقات اليوميات للطباعة والمراجعة عبر SeaORM
pub async fn get_daily_closing_history_db() -> Result<Vec<DailyClosingSummary>, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let rows = daily_closings::Entity::find()
        .order_by_desc(daily_closings::Column::Id)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب سجل الإغلاقات اليومية: {}", e))?;

    let mut summaries = Vec::with_capacity(rows.len());
    for r in rows {
        let stored_actual = r.actual_cash_counted.map(|d| d.to_string());
        let bdate = Some(
            r.business_date
                .clone()
                .unwrap_or_else(|| r.opened_at.format("%Y-%m-%d").to_string()),
        );
        if let Ok(mut summary) =
            calculate_daily_closing_db(r.id, stored_actual, false, None, None).await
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
    db: &DatabaseConnection,
    daily_closing_id: i32,
    status_label: &str,
    opening_cash: Decimal,
    active_bdate: &str,
    actual_cash_counted: Option<String>,
    closed_notes: Option<String>,
) -> Result<ActiveDailyClosingSnapshot, String> {
    let inflow_rows = CodeAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(pm.code, CASE WHEN ta.type = 'cash_box' THEN 'cash' ELSE 'bank_transfer' END) AS code,
                COALESCE(SUM(tt.amount), 0)::text AS total
         FROM treasury_transactions tt
         JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
         LEFT JOIN payment_methods pm ON pm.id = tt.payment_method_id
         WHERE tt.daily_closing_id = $1
           AND tt.tx_type = 'inflow'
         GROUP BY 1",
        [daily_closing_id.into()],
    ))
    .all(db)
    .await
    .map_err(|e| format!("فشل تجميع مقبوضات اليومية: {}", e))?;

    let mut cash_in = dec!(0);
    let mut expected_transfer = dec!(0);
    for row in inflow_rows {
        let amt = Decimal::from_str(&row.total).unwrap_or(dec!(0));
        if row.code == "cash" {
            cash_in += amt;
        } else {
            expected_transfer += amt;
        }
    }

    let outflow_agg = SingleAmountAgg::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT COALESCE(SUM(tt.amount), 0)::text AS total
         FROM treasury_transactions tt
         JOIN treasury_accounts ta ON ta.id = tt.treasury_account_id
         WHERE tt.daily_closing_id = $1
           AND tt.tx_type = 'outflow'
           AND ta.type = 'cash_box'",
        [daily_closing_id.into()],
    ))
    .one(db)
    .await
    .map_err(|e| format!("فشل تجميع مصروفات الكاش لليومية: {}", e))?;
    let cash_out = outflow_agg
        .and_then(|r| Decimal::from_str(&r.total).ok())
        .unwrap_or(dec!(0));

    let sale_rows = SaleItemRow::find_by_statement(Statement::from_sql_and_values(
        DatabaseBackend::Postgres,
        "SELECT si.id,
                si.invoice_number,
                COALESCE(c.name, 'عميل نقدي عام') AS customer_name,
                si.total_amount::text AS total_amount,
                si.paid_amount::text AS paid_amount,
                si.remaining_amount::text AS remaining_amount,
                si.status::text AS status,
                si.created_at::text AS created_at
         FROM sales_invoices si
         LEFT JOIN customers c ON c.id = si.customer_id
         WHERE (si.daily_closing_id = $1 OR (si.daily_closing_id IS NULL AND to_char(si.created_at, 'YYYY-MM-DD') = $2))
         ORDER BY si.id DESC",
        [daily_closing_id.into(), active_bdate.to_string().into()],
    ))
    .all(db)
    .await
    .map_err(|e| format!("فشل جلب فواتير مبيعات اليومية: {}", e))?;

    let mut expected_credit = dec!(0);
    let mut total_sales_amount = dec!(0);
    let mut sales = Vec::with_capacity(sale_rows.len());

    for row in sale_rows {
        let total_dec = Decimal::from_str(&row.total_amount).unwrap_or(dec!(0));
        let paid_dec = Decimal::from_str(&row.paid_amount).unwrap_or(dec!(0));
        let rem_dec = Decimal::from_str(&row.remaining_amount).unwrap_or(dec!(0));

        if row.status != "cancelled" {
            total_sales_amount += total_dec;
            expected_credit += rem_dec;
        }

        sales.push(ActiveDailyClosingSaleItem {
            id: row.id,
            invoice_number: row.invoice_number,
            customer_name: row.customer_name,
            total_amount: fmt_dec2(total_dec),
            paid_amount: fmt_dec2(paid_dec),
            remaining_amount: fmt_dec2(rem_dec),
            status: row.status,
            created_at: row.created_at,
        });
    }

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

/// جلب بيانات اليومية المفتوحة حالياً عبر SeaORM (أو آخر يومية مغلقة لليوم إذا لم تُسجل عمليات جديدة بعدها)
pub async fn get_active_daily_closing_snapshot_db() -> Result<ActiveDailyClosingSnapshot, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let local_today = Local::now().format("%Y-%m-%d").to_string();

    // 1. جلب اليومية المفتوحة عبر SeaORM Entity (مع إنشاء سجل جديد إذا لم توجد)
    let open_closings = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .order_by_asc(daily_closings::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب اليومية المفتوحة: {}", e))?;

    let active_model = match open_closings.into_iter().next() {
        Some(m) => m,
        None => daily_closings::ActiveModel {
            business_date: Set(Some(local_today.clone())),
            opening_cash_balance: Set(dec!(0.00)),
            status: Set(ShiftStatus::Open),
            ..Default::default()
        }
        .insert(&db)
        .await
        .map_err(|e| format!("فشل إنشاء سجل يومية مفتوحة: {}", e))?,
    };

    let daily_closing_id = active_model.id;
    let opening_cash = active_model.opening_cash_balance;
    let mut active_bdate = active_model
        .business_date
        .clone()
        .unwrap_or_else(|| active_model.opened_at.format("%Y-%m-%d").to_string());

    // توحيد أي سجلات مفتوحة مكررة أخرى على نفس اليومية النشطة
    consolidate_duplicate_open_closings(&db, daily_closing_id).await;

    // إذا كانت اليومية المفتوحة من يوم سابق ولكنها فارغة تماماً (0 عمليات)، قم بترحيل تاريخها تلقائياً لليوم الحالي حتى لا تعيق البيع
    if active_bdate != local_today && !daily_closing_has_activity(&db, daily_closing_id).await {
        let mut rollover: daily_closings::ActiveModel = active_model.into();
        rollover.business_date = Set(Some(local_today.clone()));
        rollover.opened_at = Set(Local::now().naive_local());
        if rollover.update(&db).await.is_ok() {
            active_bdate = local_today.clone();
        }
    }

    let open_snapshot = collect_closing_snapshot_for_id(
        &db,
        daily_closing_id,
        "open",
        opening_cash,
        &active_bdate,
        None,
        None,
    )
    .await?;

    // 2. إذا كانت اليومية المفتوحة الجديدة فارغة تماماً ولكن المستخدم أغلق يومية اليوم بالفعل، أعرض يومية اليوم المغلقة للطباعة
    let open_is_empty = open_snapshot.invoices_count == 0
        && open_snapshot.cash_in == "0.00"
        && open_snapshot.cash_out == "0.00"
        && open_snapshot.expected_transfer == "0.00";

    if open_is_empty {
        let closed_candidates = daily_closings::Entity::find()
            .filter(daily_closings::Column::Status.eq(ShiftStatus::Closed))
            .order_by_desc(daily_closings::Column::Id)
            .limit(10)
            .all(&db)
            .await
            .unwrap_or_default();

        if let Some(closed_model) = closed_candidates.into_iter().find(|dc| {
            let bdate = dc
                .business_date
                .clone()
                .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
            let cdate = dc
                .closed_at
                .map(|dt| dt.format("%Y-%m-%d").to_string())
                .unwrap_or_default();
            bdate == local_today || cdate == local_today
        }) {
            let closed_bdate = closed_model
                .business_date
                .clone()
                .unwrap_or_else(|| closed_model.opened_at.format("%Y-%m-%d").to_string());

            if let Ok(closed_snapshot) = collect_closing_snapshot_for_id(
                &db,
                closed_model.id,
                "closed_today",
                closed_model.opening_cash_balance,
                &closed_bdate,
                closed_model.actual_cash_counted.map(|d| d.to_string()),
                closed_model.notes.clone(),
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
