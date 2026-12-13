use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceItemInput {
    pub product_id: i32,
    pub product_name: String,
    pub quantity: String,
    pub unit_cost: String,
    pub unit_price: String,
    pub discount: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoicePaymentInput {
    pub payment_method_code: String, // "cash", "bank_transfer", "card"
    pub amount: String,
    pub reference_number: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceAuditRequest {
    pub items: Vec<InvoiceItemInput>,
    pub discount_amount: String,
    pub tax_amount: String,
    pub reported_total_amount: String,
    pub payments: Vec<InvoicePaymentInput>,
    pub customer_current_debt: Option<String>,
    pub customer_credit_limit: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InvoiceAuditReport {
    pub is_valid: bool,
    pub calculated_subtotal: String,
    pub calculated_total: String,
    pub cash_paid: String,
    pub bank_transfer_paid: String,
    pub card_paid: String,
    pub total_paid: String,
    pub remaining_credit: String,
    pub overall_margin_percent: String,
    pub target_margin_percent: String,
    pub credit_ratio_percent: String,
    pub max_credit_ratio_percent: String,
    pub errors: Vec<String>,
    pub warnings: Vec<String>,
}

fn parse_dec(val: &str, field_name: &str, errors: &mut Vec<String>) -> Decimal {
    match Decimal::from_str(val.trim()) {
        Ok(d) => d,
        Err(_) => {
            errors.push(format!("قيمة رقمية غير صالحة في الحقل ({}): '{}'", field_name, val));
            dec!(0)
        }
    }
}

/// المنطق المالي الصافي لفحص الفواتير وفصل الكاش عن التحويل ومراقبة نسبة الـ 30%
pub fn evaluate_invoice(
    req: &InvoiceAuditRequest,
    target_margin_percent: Decimal,
    max_credit_ratio_percent: Decimal,
) -> InvoiceAuditReport {
    let mut errors = Vec::new();
    let mut warnings = Vec::new();

    if req.items.is_empty() {
        errors.push("لا يمكن اعتماد فاتورة فارغة بدون أصناف.".to_string());
    }

    let mut subtotal = dec!(0);
    let mut total_cost = dec!(0);

    for item in &req.items {
        let qty = parse_dec(&item.quantity, "quantity", &mut errors);
        let cost = parse_dec(&item.unit_cost, "unitCost", &mut errors);
        let price = parse_dec(&item.unit_price, "unitPrice", &mut errors);
        let line_discount = parse_dec(&item.discount, "item.discount", &mut errors);

        if qty <= dec!(0) {
            errors.push(format!("كمية الصنف '{}' يجب أن تكون أكبر من صفر.", item.product_name));
        }

        let net_line = (qty * price) - line_discount;
        let line_cost = qty * cost;

        if net_line < line_cost {
            errors.push(format!(
                "تحذير حرج: الصنف '{}' يُباع بخسارة (الصافي {} أقل من التكلفة {}).",
                item.product_name,
                net_line.round_dp(2),
                line_cost.round_dp(2)
            ));
        } else if line_cost > dec!(0) {
            let item_margin = ((net_line - line_cost) / line_cost) * dec!(100);
            if item_margin < target_margin_percent {
                warnings.push(format!(
                    "هامش ربح الصنف '{}' هو {}% وهو أقل من النسبة المستهدفة ({}%).",
                    item.product_name,
                    item_margin.round_dp(2),
                    target_margin_percent.round_dp(2)
                ));
            }
        }

        subtotal += net_line;
        total_cost += line_cost;
    }

    let invoice_discount = parse_dec(&req.discount_amount, "discountAmount", &mut errors);
    let tax = parse_dec(&req.tax_amount, "taxAmount", &mut errors);
    let reported_total = parse_dec(&req.reported_total_amount, "reportedTotalAmount", &mut errors);

    let calculated_total = (subtotal - invoice_discount + tax).round_dp(2);

    if (calculated_total - reported_total.round_dp(2)).abs() > dec!(0.01) {
        errors.push(format!(
            "عدم تطابق إجمالي الفاتورة: المحسوب ({}) لا يطابق المُرسل ({}).",
            calculated_total,
            reported_total.round_dp(2)
        ));
    }

    // فصل المدفوعات حسب القناة (كاش vs تحويل بنكي vs بطاقة)
    let mut cash_paid = dec!(0);
    let mut bank_transfer_paid = dec!(0);
    let mut card_paid = dec!(0);

    for payment in &req.payments {
        let amt = parse_dec(&payment.amount, "payment.amount", &mut errors);
        if amt < dec!(0) {
            errors.push("مبلغ الدفعة لا يمكن أن يكون سالباً.".to_string());
            continue;
        }

        match payment.payment_method_code.as_str() {
            "cash" => cash_paid += amt,
            "bank_transfer" => {
                bank_transfer_paid += amt;
                let has_ref = payment
                    .reference_number
                    .as_ref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if amt > dec!(0) && !has_ref {
                    errors.push(
                        "الدفع عبر التحويل البنكي يتطلب إدخال رقم مرجع التحويل (Reference Number)."
                            .to_string(),
                    );
                }
            }
            "card" => {
                card_paid += amt;
                let has_ref = payment
                    .reference_number
                    .as_ref()
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false);
                if amt > dec!(0) && !has_ref {
                    warnings.push(
                        "يُفضّل تسجيل رقم إيصال عملية البطاقة البنكية للمطابقة.".to_string(),
                    );
                }
            }
            other => {
                errors.push(format!("طريقة دفع غير معروفة: '{}'", other));
            }
        }
    }

    let total_paid = (cash_paid + bank_transfer_paid + card_paid).round_dp(2);
    if total_paid > calculated_total {
        errors.push(format!(
            "إجمالي المدفوعات ({}) يتجاوز قيمة الفاتورة النهائية ({}).",
            total_paid, calculated_total
        ));
    }

    let remaining_credit = (calculated_total - total_paid).max(dec!(0)).round_dp(2);

    // حساب نسبة الآجل في الفاتورة ومقارنتها بنسبة 30% (max_credit_ratio)
    let credit_ratio_percent = if calculated_total > dec!(0) {
        ((remaining_credit / calculated_total) * dec!(100)).round_dp(2)
    } else {
        dec!(0)
    };

    if credit_ratio_percent > max_credit_ratio_percent {
        warnings.push(format!(
            "نسبة المبلغ الآجل في الفاتورة ({}%) تتجاوز السقف المعياري المحدد بالنظام ({}%).",
            credit_ratio_percent, max_credit_ratio_percent
        ));
    }

    // التحقق من سقف ائتمان العميل إن وُجد دين متبقٍ
    if remaining_credit > dec!(0) {
        if let Some(limit_str) = &req.customer_credit_limit {
            let credit_limit = parse_dec(limit_str, "customerCreditLimit", &mut errors);
            let current_debt = req
                .customer_current_debt
                .as_deref()
                .map(|d| parse_dec(d, "customerCurrentDebt", &mut errors))
                .unwrap_or(dec!(0));

            if credit_limit > dec!(0) && (current_debt + remaining_credit) > credit_limit {
                errors.push(format!(
                    "تجاوز سقف مديونية العميل: المديونية بعد الفاتورة ({}) تتخطى الحد المسموح ({}).",
                    (current_debt + remaining_credit).round_dp(2),
                    credit_limit.round_dp(2)
                ));
            }
        }
    }

    let net_revenue_before_tax = subtotal - invoice_discount;
    let overall_margin_percent = if total_cost > dec!(0) {
        (((net_revenue_before_tax - total_cost) / total_cost) * dec!(100)).round_dp(2)
    } else {
        dec!(0)
    };

    InvoiceAuditReport {
        is_valid: errors.is_empty(),
        calculated_subtotal: subtotal.round_dp(2).to_string(),
        calculated_total: calculated_total.to_string(),
        cash_paid: cash_paid.round_dp(2).to_string(),
        bank_transfer_paid: bank_transfer_paid.round_dp(2).to_string(),
        card_paid: card_paid.round_dp(2).to_string(),
        total_paid: total_paid.to_string(),
        remaining_credit: remaining_credit.to_string(),
        overall_margin_percent: overall_margin_percent.to_string(),
        target_margin_percent: target_margin_percent.round_dp(2).to_string(),
        credit_ratio_percent: credit_ratio_percent.to_string(),
        max_credit_ratio_percent: max_credit_ratio_percent.round_dp(2).to_string(),
        errors,
        warnings,
    }
}

/// دالة فحص الفاتورة المرتبطة بقاعدة البيانات (تقرأ نسب الـ 30% من جدول system_settings تلقائياً)
pub async fn verify_invoice_with_db(req: InvoiceAuditRequest) -> Result<InvoiceAuditReport, String> {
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
