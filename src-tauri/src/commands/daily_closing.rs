use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use std::str::FromStr;

pub use crate::validations::{compute_closing_math, DailyClosingSummary};

/// قراءة بيانات الوردية من PostgreSQL وحساب إغلاق اليومية عبر validations::compute_closing_math
pub async fn calculate_daily_closing_db(
    daily_closing_id: i32,
    actual_cash_counted: Option<String>,
    persist_close: bool,
    closed_by_user_id: Option<i32>,
    notes: Option<String>,
) -> Result<DailyClosingSummary, String> {
    let client = crate::db::connect_db().await?;

    // 1. جلب بيانات الوردية المفتوحة
    let shift_row = client
        .query_opt(
            "SELECT opening_cash_balance::text, status::text FROM daily_closings WHERE id = $1",
            &[&daily_closing_id],
        )
        .await
        .map_err(|e| format!("خطأ في استعلام daily_closings: {}", e))?
        .ok_or_else(|| format!("لم يتم العثور على وردية بالمعرّف {}", daily_closing_id))?;

    let opening_str: String = shift_row.get(0);
    let current_status: String = shift_row.get(1);
    let opening_cash = Decimal::from_str(&opening_str).unwrap_or(dec!(0));

    // 2. حساب مقبوضات الوردية (فواتير المبيعات + سندات القبض) مفصولة حسب طريقة الدفع
    let payment_rows = client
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

    // 3. حساب المصروفات/المسحوبات النقدية من خزينة الكاش فقط خلال هذه الوردية
    let expense_row = client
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
        .map_err(|e| format!("خطأ في حساب المصروفات النقدية: {}", e))?;

    let cash_outflow_str: String = expense_row.get(0);
    let cash_outflow = Decimal::from_str(&cash_outflow_str).unwrap_or(dec!(0));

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

    let summary = compute_closing_math(
        daily_closing_id,
        opening_cash,
        cash_inflow,
        cash_outflow,
        bank_transfer_total,
        card_payments_total,
        counted_dec,
        final_status,
    );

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

        client
            .execute(
                "UPDATE daily_closings
                 SET status = 'closed',
                     closed_by_user_id = $2,
                     expected_cash_total = $3,
                     actual_cash_counted = $4,
                     cash_difference = $5,
                     total_bank_transfers = $6,
                     total_card_payments = $7,
                     total_sales = $8,
                     total_expenses = $9,
                     notes = COALESCE($10, notes),
                     closed_at = NOW()
                 WHERE id = $1",
                &[
                    &daily_closing_id,
                    &closed_by_user_id,
                    &expected_dec,
                    &counted_val,
                    &diff_dec,
                    &bank_transfer_total,
                    &card_payments_total,
                    &total_sales_dec,
                    &cash_outflow,
                    &notes,
                ],
            )
            .await
            .map_err(|e| format!("فشل تحديث سجل إغلاق اليومية: {}", e))?;
    }

    Ok(summary)
}
