use rust_decimal::{Decimal, RoundingStrategy};
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

// ==========================================
// الهياكل الموحدة للتدقيق المالي وإغلاق اليومية
// ==========================================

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

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyClosingSummary {
    pub daily_closing_id: i32,
    pub opening_cash_balance: String,
    pub cash_sales_inflow: String,
    pub cash_expenses_outflow: String,
    /// الرصيد المتوقع فعلياً داخل درج الكاش فقط (دون التحويلات أو البطاقات)
    pub expected_cash_in_drawer: String,
    pub actual_cash_counted: Option<String>,
    pub cash_difference: Option<String>,
    /// إجمالي التحويلات البنكية (مفصول تماماً عن درج الكاش)
    pub bank_transfer_total: String,
    /// إجمالي مدفوعات البطاقات البنكية (مفصول تماماً عن درج الكاش)
    pub card_payments_total: String,
    pub total_non_cash: String,
    pub total_revenue_all_channels: String,
    pub status: String,
}

// ==========================================
// دوال التقريب والتنسيق العشري المالي (Half-Up / MidpointAwayFromZero)
// ==========================================

#[inline]
pub fn round_money(val: Decimal) -> Decimal {
    val.round_dp_with_strategy(2, RoundingStrategy::MidpointAwayFromZero)
}

#[inline]
pub fn fmt_money(val: Decimal) -> String {
    format!("{:.2}", round_money(val))
}

fn parse_dec(val: &str, field_name: &str, errors: &mut Vec<String>) -> Decimal {
    match Decimal::from_str(val.trim()) {
        Ok(d) => d,
        Err(_) => {
            errors.push(format!(
                "قيمة رقمية غير صالحة في الحقل ({}): '{}'",
                field_name, val
            ));
            dec!(0)
        }
    }
}

// ==========================================
// 1. الدالة النقية لتدقيق الفواتير وفصل الكاش عن التحويل ومراقبة نسبة 30%
// ==========================================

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
            errors.push(format!(
                "كمية الصنف '{}' يجب أن تكون أكبر من صفر.",
                item.product_name
            ));
        }
        if cost < dec!(0) || price < dec!(0) || line_discount < dec!(0) {
            errors.push(format!(
                "أسعار أو خصم الصنف '{}' لا يمكن أن تكون سالبة.",
                item.product_name
            ));
        }

        let net_line = round_money(qty * price) - round_money(line_discount);
        let line_cost = round_money(qty * cost);

        if net_line < line_cost {
            errors.push(format!(
                "تحذير حرج: الصنف '{}' يُباع بخسارة (الصافي {} أقل من التكلفة {}).",
                item.product_name,
                fmt_money(net_line),
                fmt_money(line_cost)
            ));
        } else if line_cost > dec!(0) {
            let item_margin = round_money(((net_line - line_cost) / line_cost) * dec!(100));
            if item_margin < target_margin_percent {
                warnings.push(format!(
                    "هامش ربح الصنف '{}' هو {}% وهو أقل من النسبة المستهدفة ({}%).",
                    item.product_name,
                    fmt_money(item_margin),
                    fmt_money(target_margin_percent)
                ));
            }
        }

        subtotal += net_line;
        total_cost += line_cost;
    }

    let invoice_discount = round_money(parse_dec(&req.discount_amount, "discountAmount", &mut errors));
    let tax = round_money(parse_dec(&req.tax_amount, "taxAmount", &mut errors));
    let reported_total = round_money(parse_dec(
        &req.reported_total_amount,
        "reportedTotalAmount",
        &mut errors,
    ));

    if invoice_discount < dec!(0) || tax < dec!(0) {
        errors.push("الخصم الكلي أو الضريبة لا يمكن أن يكونا بقيمة سالبة.".to_string());
    }

    let net_revenue_before_tax = round_money(subtotal - invoice_discount);
    if !req.items.is_empty() && net_revenue_before_tax < total_cost {
        errors.push(format!(
            "الخصم الكلي على الفاتورة يؤدي للبيع بخسارة: صافي الإيراد ({}) أقل من إجمالي التكلفة ({}).",
            fmt_money(net_revenue_before_tax),
            fmt_money(total_cost)
        ));
    }

    let calculated_total = round_money(net_revenue_before_tax + tax);

    if (calculated_total - reported_total).abs() > dec!(0.01) {
        errors.push(format!(
            "عدم تطابق إجمالي الفاتورة: المحسوب ({}) لا يطابق المُرسل ({}).",
            fmt_money(calculated_total),
            fmt_money(reported_total)
        ));
    }

    // فصل المدفوعات حسب القناة (كاش vs تحويل بنكي vs بطاقة)
    let mut cash_paid = dec!(0);
    let mut bank_transfer_paid = dec!(0);
    let mut card_paid = dec!(0);

    for payment in &req.payments {
        let amt = round_money(parse_dec(&payment.amount, "payment.amount", &mut errors));
        if amt < dec!(0) {
            errors.push("مبلغ الدفعة لا يمكن أن يكون سالباً.".to_string());
            continue;
        }

        match payment.payment_method_code.trim() {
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

    let total_paid = round_money(cash_paid + bank_transfer_paid + card_paid);
    if total_paid > calculated_total {
        errors.push(format!(
            "إجمالي المدفوعات ({}) يتجاوز قيمة الفاتورة النهائية ({}).",
            fmt_money(total_paid),
            fmt_money(calculated_total)
        ));
    }

    let remaining_credit = round_money((calculated_total - total_paid).max(dec!(0)));

    // حساب نسبة الآجل في الفاتورة ومقارنتها بنسبة 30% (max_credit_ratio)
    let credit_ratio_percent = if calculated_total > dec!(0) {
        round_money((remaining_credit / calculated_total) * dec!(100))
    } else {
        dec!(0)
    };

    if credit_ratio_percent > max_credit_ratio_percent {
        warnings.push(format!(
            "نسبة المبلغ الآجل في الفاتورة ({}%) تتجاوز السقف المعياري المحدد بالنظام ({}%).",
            fmt_money(credit_ratio_percent),
            fmt_money(max_credit_ratio_percent)
        ));
    }

    // التحقق من سقف ائتمان العميل إن وُجد دين متبقٍ
    if remaining_credit > dec!(0) {
        if let Some(limit_str) = &req.customer_credit_limit {
            let credit_limit = round_money(parse_dec(limit_str, "customerCreditLimit", &mut errors));
            let current_debt = req
                .customer_current_debt
                .as_deref()
                .map(|d| round_money(parse_dec(d, "customerCurrentDebt", &mut errors)))
                .unwrap_or(dec!(0));

            if credit_limit > dec!(0) && (current_debt + remaining_credit) > credit_limit {
                errors.push(format!(
                    "تجاوز سقف مديونية العميل: المديونية بعد الفاتورة ({}) تتخطى الحد المسموح ({}).",
                    fmt_money(current_debt + remaining_credit),
                    fmt_money(credit_limit)
                ));
            }
        }
    }

    let overall_margin_percent = if total_cost > dec!(0) {
        round_money(((net_revenue_before_tax - total_cost) / total_cost) * dec!(100))
    } else {
        dec!(0)
    };

    if total_cost > dec!(0)
        && net_revenue_before_tax >= total_cost
        && overall_margin_percent < target_margin_percent
        && warnings.is_empty()
    {
        warnings.push(format!(
            "إجمالي هامش ربح الفاتورة بعد الخصم ({}%) أقل من النسبة المستهدفة ({}%).",
            fmt_money(overall_margin_percent),
            fmt_money(target_margin_percent)
        ));
    }

    InvoiceAuditReport {
        is_valid: errors.is_empty(),
        calculated_subtotal: fmt_money(subtotal),
        calculated_total: fmt_money(calculated_total),
        cash_paid: fmt_money(cash_paid),
        bank_transfer_paid: fmt_money(bank_transfer_paid),
        card_paid: fmt_money(card_paid),
        total_paid: fmt_money(total_paid),
        remaining_credit: fmt_money(remaining_credit),
        overall_margin_percent: fmt_money(overall_margin_percent),
        target_margin_percent: fmt_money(target_margin_percent),
        credit_ratio_percent: fmt_money(credit_ratio_percent),
        max_credit_ratio_percent: fmt_money(max_credit_ratio_percent),
        errors,
        warnings,
    }
}

// ==========================================
// 2. الدالة النقية لحساب إغلاق اليومية وفصل درج الكاش عن التحويل والبطاقات
// ==========================================

pub fn compute_closing_math(
    daily_closing_id: i32,
    opening_cash: Decimal,
    cash_inflow: Decimal,
    cash_outflow: Decimal,
    bank_transfer_total: Decimal,
    card_payments_total: Decimal,
    actual_cash_counted: Option<Decimal>,
    status: &str,
) -> DailyClosingSummary {
    let expected_cash = round_money(opening_cash + cash_inflow - cash_outflow);
    let total_non_cash = round_money(bank_transfer_total + card_payments_total);
    let total_revenue = round_money(cash_inflow + total_non_cash);

    let cash_diff = actual_cash_counted.map(|counted| round_money(round_money(counted) - expected_cash));

    DailyClosingSummary {
        daily_closing_id,
        opening_cash_balance: fmt_money(opening_cash),
        cash_sales_inflow: fmt_money(cash_inflow),
        cash_expenses_outflow: fmt_money(cash_outflow),
        expected_cash_in_drawer: fmt_money(expected_cash),
        actual_cash_counted: actual_cash_counted.map(fmt_money),
        cash_difference: cash_diff.map(fmt_money),
        bank_transfer_total: fmt_money(bank_transfer_total),
        card_payments_total: fmt_money(card_payments_total),
        total_non_cash: fmt_money(total_non_cash),
        total_revenue_all_channels: fmt_money(total_revenue),
        status: status.to_string(),
    }
}

#[derive(Debug, Clone, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DailyClosingVariancesRequest {
    pub opening_cash: String,
    pub cash_in: String,
    pub cash_out: String,
    pub actual_cash: String,
    pub expected_transfer: String,
    pub actual_transfer: String,
    pub expected_credit: String,
    pub actual_credit: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DailyClosingVariances {
    // 1. الكاش
    pub expected_cash: Decimal,
    pub actual_cash: Decimal,
    pub cash_variance: Decimal,

    // 2. التحويل
    pub expected_transfer: Decimal,
    pub actual_transfer: Decimal,
    pub transfer_variance: Decimal,

    // 3. الآجل
    pub expected_credit: Decimal,
    pub actual_credit: Decimal,
    pub credit_variance: Decimal,

    /// true إذا كان أي فرق من الفروقات الثلاثة لا يساوي 0.00
    pub has_any_variance: bool,
}

/// حساب فروقات إغلاق اليومية الثلاثة (الكاش، التحويل، الآجل) بدقة Decimal بدون نظام ورديات
pub fn calculate_daily_closing_variances_core(
    opening_cash: Decimal,
    cash_in: Decimal,
    cash_out: Decimal,
    actual_cash: Decimal,
    expected_transfer: Decimal,
    actual_transfer: Decimal,
    expected_credit: Decimal,
    actual_credit: Decimal,
) -> DailyClosingVariances {
    let expected_cash = round_money(opening_cash + cash_in - cash_out);
    let actual_cash_r = round_money(actual_cash);
    let cash_variance = round_money(actual_cash_r - expected_cash);

    let expected_transfer_r = round_money(expected_transfer);
    let actual_transfer_r = round_money(actual_transfer);
    let transfer_variance = round_money(actual_transfer_r - expected_transfer_r);

    let expected_credit_r = round_money(expected_credit);
    let actual_credit_r = round_money(actual_credit);
    let credit_variance = round_money(actual_credit_r - expected_credit_r);

    let has_any_variance =
        cash_variance != dec!(0) || transfer_variance != dec!(0) || credit_variance != dec!(0);

    DailyClosingVariances {
        expected_cash,
        actual_cash: actual_cash_r,
        cash_variance,
        expected_transfer: expected_transfer_r,
        actual_transfer: actual_transfer_r,
        transfer_variance,
        expected_credit: expected_credit_r,
        actual_credit: actual_credit_r,
        credit_variance,
        has_any_variance,
    }
}

pub fn calculate_daily_closing_variances_from_request(
    req: &DailyClosingVariancesRequest,
) -> Result<DailyClosingVariances, String> {
    let mut errors = Vec::new();
    let opening_cash = parse_dec(&req.opening_cash, "openingCash", &mut errors);
    let cash_in = parse_dec(&req.cash_in, "cashIn", &mut errors);
    let cash_out = parse_dec(&req.cash_out, "cashOut", &mut errors);
    let actual_cash = parse_dec(&req.actual_cash, "actualCash", &mut errors);
    let expected_transfer = parse_dec(&req.expected_transfer, "expectedTransfer", &mut errors);
    let actual_transfer = parse_dec(&req.actual_transfer, "actualTransfer", &mut errors);
    let expected_credit = parse_dec(&req.expected_credit, "expectedCredit", &mut errors);
    let actual_credit = parse_dec(&req.actual_credit, "actualCredit", &mut errors);

    if !errors.is_empty() {
        return Err(errors.join(" | "));
    }

    Ok(calculate_daily_closing_variances_core(
        opening_cash,
        cash_in,
        cash_out,
        actual_cash,
        expected_transfer,
        actual_transfer,
        expected_credit,
        actual_credit,
    ))
}

// ==========================================
// 3. اختبارات الوحدة الشاملة باستخدام rust_decimal
// ==========================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_decimal_precision_no_floating_point_drift() {
        // في الفاصلة العائمة التقليدية: 0.1 + 0.2 = 0.30000000000000004، أما مع rust_decimal فتساوي 0.30 تماماً
        // وكذلك بيع زيت كسري 4.333 لتر × 215.50 = 933.7615 -> يُقرّب مالياً بدقة Half-Up إلى 933.76
        let req = InvoiceAuditRequest {
            items: vec![
                InvoiceItemInput {
                    product_id: 10,
                    product_name: "إضافة تنظيف بخاخات".to_string(),
                    quantity: "1.000".to_string(),
                    unit_cost: "0.10".to_string(),
                    unit_price: "0.20".to_string(),
                    discount: "0.00".to_string(),
                },
                InvoiceItemInput {
                    product_id: 11,
                    product_name: "زيت محرك سائب باللتر 10W-40".to_string(),
                    quantity: "4.333".to_string(),
                    unit_cost: "150.00".to_string(), // 4.333 * 150 = 649.95
                    unit_price: "215.50".to_string(), // 4.333 * 215.50 = 933.7615 -> 933.76
                    discount: "0.00".to_string(),
                },
            ],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.10".to_string(), // 0.20 + 933.76 + 0.10 = 934.06
            reported_total_amount: "934.06".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "cash".to_string(),
                amount: "934.06".to_string(),
                reference_number: None,
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(report.is_valid, "Errors: {:?}", report.errors);
        assert_eq!(report.calculated_subtotal, "933.96");
        assert_eq!(report.calculated_total, "934.06");
        assert_eq!(report.cash_paid, "934.06");
        assert_eq!(report.remaining_credit, "0.00");
    }

    #[test]
    fn test_valid_mixed_payment_separates_cash_bank_and_card() {
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 1,
                product_name: "طقم كلتش كامل OEM".to_string(),
                quantity: "1.000".to_string(),
                unit_cost: "2000.00".to_string(),
                unit_price: "2800.00".to_string(), // هامش 40% (> 30%)
                discount: "0.00".to_string(),
            }],
            discount_amount: "100.00".to_string(),
            tax_amount: "300.00".to_string(),
            reported_total_amount: "3000.00".to_string(), // 2800 - 100 + 300 = 3000
            payments: vec![
                InvoicePaymentInput {
                    payment_method_code: "cash".to_string(),
                    amount: "1000.00".to_string(),
                    reference_number: None,
                },
                InvoicePaymentInput {
                    payment_method_code: "bank_transfer".to_string(),
                    amount: "1200.00".to_string(),
                    reference_number: Some("INSTA-2026-551".to_string()),
                },
                InvoicePaymentInput {
                    payment_method_code: "card".to_string(),
                    amount: "800.00".to_string(),
                    reference_number: Some("POS-9901".to_string()),
                },
            ],
            customer_current_debt: Some("0.00".to_string()),
            customer_credit_limit: Some("5000.00".to_string()),
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(report.is_valid, "Errors: {:?}", report.errors);
        assert_eq!(report.cash_paid, "1000.00");
        assert_eq!(report.bank_transfer_paid, "1200.00");
        assert_eq!(report.card_paid, "800.00");
        assert_eq!(report.total_paid, "3000.00");
        assert_eq!(report.remaining_credit, "0.00");
        assert_eq!(report.overall_margin_percent, "35.00"); // (2700 - 2000) / 2000 = 35%
        assert!(report.warnings.is_empty());
    }

    #[test]
    fn test_bank_transfer_without_reference_is_rejected() {
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 2,
                product_name: "بطارية جافة 70 أمبير".to_string(),
                quantity: "1".to_string(),
                unit_cost: "1500.00".to_string(),
                unit_price: "2100.00".to_string(),
                discount: "0.00".to_string(),
            }],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "2100.00".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "bank_transfer".to_string(),
                amount: "2100.00".to_string(),
                reference_number: Some("   ".to_string()), // مسافات فارغة -> يجب رفضه
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(!report.is_valid);
        assert!(report
            .errors
            .iter()
            .any(|e| e.contains("رقم مرجع التحويل")));
    }

    #[test]
    fn test_selling_below_cost_or_excessive_invoice_discount_is_rejected() {
        // الصنف ظاهرياً بربح، لكن خصم الفاتورة الكلي يسبب بيعاً بخسارة
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 5,
                product_name: "ردياتير مياه ألمنيوم".to_string(),
                quantity: "1".to_string(),
                unit_cost: "1000.00".to_string(),
                unit_price: "1350.00".to_string(),
                discount: "0.00".to_string(),
            }],
            discount_amount: "400.00".to_string(), // الصافي 950 أقل من التكلفة 1000!
            tax_amount: "0.00".to_string(),
            reported_total_amount: "950.00".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "cash".to_string(),
                amount: "950.00".to_string(),
                reference_number: None,
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(!report.is_valid);
        assert!(report
            .errors
            .iter()
            .any(|e| e.contains("للبيع بخسارة")));
    }

    #[test]
    fn test_margin_below_30_percent_warns_without_blocking_valid_sale() {
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 6,
                product_name: "زيت فتيس أوتوماتيك ATF".to_string(),
                quantity: "2".to_string(),
                unit_cost: "200.00".to_string(), // التكلفة 400
                unit_price: "240.00".to_string(), // البيع 480 -> هامش 20% (< 30%)
                discount: "0.00".to_string(),
            }],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "480.00".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "cash".to_string(),
                amount: "480.00".to_string(),
                reference_number: None,
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(report.is_valid, "البيع المسموح بهمش منخفض يجب ألا يُحظر");
        assert_eq!(report.overall_margin_percent, "20.00");
        assert_eq!(report.warnings.len(), 1);
        assert!(report.warnings[0].contains("20.00%"));
    }

    #[test]
    fn test_credit_ratio_30_percent_warning_and_customer_credit_limit_block() {
        // فاتورة بقيمة 1000، المدفوع 500 كاش والمتبقي 500 آجل (نسبة الآجل 50% > 30%)
        // حالة 1: ضمن سقف ائتمان العميل (السقف 2000 والمديونية السابقة 1000 -> 1500 <= 2000) -> مسموح مع تحذير 30%
        let mut req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 7,
                product_name: "مساعدين أمامي زوج".to_string(),
                quantity: "1".to_string(),
                unit_cost: "700.00".to_string(),
                unit_price: "1000.00".to_string(), // هامش 42.86% (> 30%)
                discount: "0.00".to_string(),
            }],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "1000.00".to_string(),
            payments: vec![InvoicePaymentInput {
                payment_method_code: "cash".to_string(),
                amount: "500.00".to_string(),
                reference_number: None,
            }],
            customer_current_debt: Some("1000.00".to_string()),
            customer_credit_limit: Some("2000.00".to_string()),
        };

        let allowed_report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(allowed_report.is_valid);
        assert_eq!(allowed_report.credit_ratio_percent, "50.00");
        assert!(allowed_report
            .warnings
            .iter()
            .any(|w| w.contains("50.00%")));

        // حالة 2: المديونية السابقة 1700 + 500 = 2200 (> 2000 السقف) -> يُرفض في errors!
        req.customer_current_debt = Some("1700.00".to_string());
        let blocked_report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(!blocked_report.is_valid);
        assert!(blocked_report
            .errors
            .iter()
            .any(|e| e.contains("تجاوز سقف مديونية العميل")));
    }

    #[test]
    fn test_overpayment_and_mismatched_total_are_rejected() {
        let req = InvoiceAuditRequest {
            items: vec![InvoiceItemInput {
                product_id: 8,
                product_name: "فلتر هواء".to_string(),
                quantity: "1".to_string(),
                unit_cost: "100.00".to_string(),
                unit_price: "150.00".to_string(),
                discount: "0.00".to_string(),
            }],
            discount_amount: "0.00".to_string(),
            tax_amount: "0.00".to_string(),
            reported_total_amount: "140.00".to_string(), // لا يطابق 150.00
            payments: vec![InvoicePaymentInput {
                payment_method_code: "cash".to_string(),
                amount: "200.00".to_string(), // أكبر من 150.00
                reference_number: None,
            }],
            customer_current_debt: None,
            customer_credit_limit: None,
        };

        let report = evaluate_invoice(&req, dec!(30), dec!(30));
        assert!(!report.is_valid);
        assert_eq!(report.errors.len(), 2);
    }

    #[test]
    fn test_daily_closing_strict_isolation_and_cash_differences() {
        // 1. حالة المطابقة التامة (0.00): التحويلات والبطاقات لا تدخل درج الكاش إطلاقاً
        let exact = compute_closing_math(
            10,
            dec!(500.00),  // افتتاحي كاش
            dec!(3250.75), // مقبوضات كاش
            dec!(250.25),  // مصروفات كاش
            dec!(4100.00), // تحويلات بنكية
            dec!(900.50),  // بطاقات
            Some(dec!(3500.50)), // 500 + 3250.75 - 250.25 = 3500.50
            "closed",
        );
        assert_eq!(exact.expected_cash_in_drawer, "3500.50");
        assert_eq!(exact.cash_difference.as_deref(), Some("0.00"));
        assert_eq!(exact.total_non_cash, "5000.50");
        assert_eq!(exact.total_revenue_all_channels, "8251.25");

        // 2. حالة العجز النقدي (-25.50)
        let shortage = compute_closing_math(
            11,
            dec!(1000),
            dec!(2000),
            dec!(100),
            dec!(500),
            dec!(0),
            Some(dec!(2874.50)), // المتوقع 2900.00
            "closed",
        );
        assert_eq!(shortage.expected_cash_in_drawer, "2900.00");
        assert_eq!(shortage.cash_difference.as_deref(), Some("-25.50"));

        // 3. حالة الزيادة النقدية (+10.25)
        let surplus = compute_closing_math(
            12,
            dec!(1000),
            dec!(2000),
            dec!(100),
            dec!(0),
            dec!(0),
            Some(dec!(2910.25)), // المتوقع 2900.00
            "closed",
        );
        assert_eq!(surplus.cash_difference.as_deref(), Some("10.25"));
    }

    #[test]
    fn test_daily_closing_three_variances_cash_transfer_credit() {
        // 1. حالة مطابقة تامة في القنوات الثلاث
        let exact = calculate_daily_closing_variances_core(
            dec!(1000.00), // opening_cash
            dec!(4000.00), // cash_in
            dec!(500.00),  // cash_out -> expected_cash = 4500.00
            dec!(4500.00), // actual_cash
            dec!(2200.00), // expected_transfer
            dec!(2200.00), // actual_transfer
            dec!(850.50),  // expected_credit
            dec!(850.50),  // actual_credit
        );
        assert_eq!(exact.expected_cash, dec!(4500.00));
        assert_eq!(exact.cash_variance, dec!(0.00));
        assert_eq!(exact.transfer_variance, dec!(0.00));
        assert_eq!(exact.credit_variance, dec!(0.00));
        assert!(!exact.has_any_variance);

        // 2. حالة وجود فروقات منفصلة في الكاش (-50) والتحويل (+20.50) والآجل (-10.25)
        let diff = calculate_daily_closing_variances_core(
            dec!(1000.00),
            dec!(4000.00),
            dec!(500.00),
            dec!(4450.00), // عجز كاش -50.00
            dec!(2200.00),
            dec!(2220.50), // زيادة تحويل +20.50
            dec!(850.50),
            dec!(840.25),  // فرق آجل -10.25
        );
        assert_eq!(diff.cash_variance, dec!(-50.00));
        assert_eq!(diff.transfer_variance, dec!(20.50));
        assert_eq!(diff.credit_variance, dec!(-10.25));
        assert!(diff.has_any_variance);
    }
}
