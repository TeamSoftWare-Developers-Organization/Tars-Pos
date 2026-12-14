use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use std::str::FromStr;

pub use crate::validations::{
    evaluate_invoice, InvoiceAuditReport, InvoiceAuditRequest, InvoiceItemInput,
    InvoicePaymentInput,
};

/// دالة فحص الفاتورة المرتبطة بقاعدة البيانات (تقرأ نسب الـ 30% من جدول system_settings تلقائياً وتستدعي validations::evaluate_invoice)
pub async fn verify_invoice_with_db(
    req: InvoiceAuditRequest,
) -> Result<InvoiceAuditReport, String> {
    let (target_margin, max_credit) = match crate::db::connect_db().await {
        Ok(client) => {
            let tm_str =
                crate::db::get_setting_or_default(&client, "target_profit_margin_percent", "30")
                    .await;
            let mc_str =
                crate::db::get_setting_or_default(&client, "max_credit_ratio", "30").await;
            let tm = Decimal::from_str(&tm_str).unwrap_or(dec!(30));
            let mc = Decimal::from_str(&mc_str).unwrap_or(dec!(30));
            (tm, mc)
        }
        Err(_) => (dec!(30), dec!(30)),
    };

    Ok(evaluate_invoice(&req, target_margin, max_credit))
}
