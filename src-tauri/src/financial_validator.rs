use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use serde::{Deserialize, Serialize};
use std::str::FromStr;

pub const ACCOUNT_CASH_BOX: &str = "1010";
pub const ACCOUNT_BANK: &str = "1020";
pub const ACCOUNT_RECEIVABLES: &str = "1100";
pub const ACCOUNT_INVENTORY: &str = "1200";
pub const ACCOUNT_SUPPLIERS: &str = "2010";
pub const ACCOUNT_SALES_REVENUE: &str = "4010";
pub const ACCOUNT_SALES_RETURNS: &str = "4020";
pub const ACCOUNT_COGS: &str = "5010";
pub const ACCOUNT_TRANSPORT_EXPENSE: &str = "5020";
pub const ACCOUNT_DAMAGED_LOSS: &str = "5030";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LiquidityChannel {
    CashDrawer,
    BankTransfer,
    Card,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LiquidityBreakdown {
    pub cash_total: Decimal,
    pub bank_transfer_total: Decimal,
    pub card_total: Decimal,
    pub non_cash_total: Decimal,
    pub total_paid: Decimal,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalLineSpec {
    pub account_code: String,
    pub debit: Decimal,
    pub credit: Decimal,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShiftCashMetrics {
    pub expected_cash: Decimal,
    pub cash_variance: Option<Decimal>,
}

/// تحليل مبلغ عشري صارم يجب أن يكون أكبر من الصفر (> 0)
pub fn parse_positive_decimal(raw: &str, field_name: &str) -> Result<Decimal, String> {
    let val = Decimal::from_str(raw.trim())
        .map_err(|_| format!("قيمة رقمية غير صالحة في الحقل ({}): '{}'", field_name, raw))?;
    if val <= dec!(0) {
        return Err(format!(
            "يجب أن تكون قيمة ({}) أكبر من الصفر، القيمة المدخلة: {}",
            field_name, val
        ));
    }
    Ok(val)
}

/// تحليل مبلغ عشري يجب أن يكون صفراً أو موجباً (>= 0)
pub fn parse_non_negative_decimal(raw: &str, field_name: &str) -> Result<Decimal, String> {
    let val = Decimal::from_str(raw.trim())
        .map_err(|_| format!("قيمة رقمية غير صالحة في الحقل ({}): '{}'", field_name, raw))?;
    if val < dec!(0) {
        return Err(format!(
            "لا يُسمح بقيم سالبة في الحقل ({}): {}",
            field_name, val
        ));
    }
    Ok(val)
}

/// تصنيف قناة الدفع وفصل الكاش الفعلي عن التحويلات المصرفية والبطاقات
pub fn classify_payment_channel(code: &str) -> Result<LiquidityChannel, String> {
    match code.trim() {
        "cash" => Ok(LiquidityChannel::CashDrawer),
        "bank_transfer" => Ok(LiquidityChannel::BankTransfer),
        "card" => Ok(LiquidityChannel::Card),
        other => Err(format!("طريقة دفع غير مدعومة: '{}'", other)),
    }
}

/// تجميع المدفوعات مع فصل مسارات السيولة (كاش الدرج مقابل التحويلات المصرفية)
pub fn split_payments_by_channel(
    payments: &[(String, Decimal, Option<String>)],
) -> Result<LiquidityBreakdown, String> {
    let mut cash_total = dec!(0);
    let mut bank_transfer_total = dec!(0);
    let mut card_total = dec!(0);

    for (code, amount, reference_number) in payments {
        if *amount <= dec!(0) {
            return Err("قيمة كل دفعة يجب أن تكون أكبر من صفر.".to_string());
        }

        match classify_payment_channel(code)? {
            LiquidityChannel::CashDrawer => {
                cash_total += *amount;
            }
            LiquidityChannel::BankTransfer => {
                let has_ref = reference_number
                    .as_ref()
                    .map(|r| !r.trim().is_empty())
                    .unwrap_or(false);
                if !has_ref {
                    return Err(
                        "التحويل المصرفي يتطلب إدخال رقم مرجع التحويل (Reference Number)."
                            .to_string(),
                    );
                }
                bank_transfer_total += *amount;
            }
            LiquidityChannel::Card => {
                card_total += *amount;
            }
        }
    }

    let cash_total = cash_total.round_dp(2);
    let bank_transfer_total = bank_transfer_total.round_dp(2);
    let card_total = card_total.round_dp(2);
    let non_cash_total = (bank_transfer_total + card_total).round_dp(2);
    let total_paid = (cash_total + non_cash_total).round_dp(2);

    Ok(LiquidityBreakdown {
        cash_total,
        bank_transfer_total,
        card_total,
        non_cash_total,
        total_paid,
    })
}

/// فحص حد الائتمان للعميل عند البيع الآجل: (الرصيد الحالي + الآجل الجديد) <= حد الائتمان
pub fn validate_credit_limit(
    current_debt: Decimal,
    new_credit: Decimal,
    credit_limit: Decimal,
) -> Result<Decimal, String> {
    if new_credit < dec!(0) {
        return Err("المبلغ الآجل لا يمكن أن يكون سالباً.".to_string());
    }
    if new_credit == dec!(0) {
        return Ok(current_debt.round_dp(2));
    }
    if credit_limit <= dec!(0) {
        return Err(
            "العميل المحدد لا يملك حد ائتمان مفعّل (credit_limit = 0) ولا يُسمح له بالبيع الآجل."
                .to_string(),
        );
    }

    let projected_debt = (current_debt + new_credit).round_dp(2);
    if projected_debt > credit_limit.round_dp(2) {
        return Err(format!(
            "تجاوز حد الائتمان المسموح للعميل: الرصيد الحالي ({}) + الآجل الجديد ({}) = ({}) يتخطى الحد الأقصى ({}).",
            current_debt.round_dp(2),
            new_credit.round_dp(2),
            projected_debt,
            credit_limit.round_dp(2)
        ));
    }

    Ok(projected_debt)
}

/// التحقق الإجباري من توازن القيد المزدوج (SUM(debit) == SUM(credit)) قبل أي COMMIT
pub fn validate_double_entry(lines: &[JournalLineSpec]) -> Result<(Decimal, Decimal), String> {
    if lines.len() < 2 {
        return Err("القيد المحاسبي المزدوج يجب أن يحتوي على طرفين (مدين ودائن) على الأقل.".to_string());
    }

    let mut total_debit = dec!(0);
    let mut total_credit = dec!(0);

    for (idx, line) in lines.iter().enumerate() {
        let d = line.debit.round_dp(2);
        let c = line.credit.round_dp(2);

        if d < dec!(0) || c < dec!(0) {
            return Err(format!(
                "سطر القيد رقم {} يحتوي على قيمة سالبة (مدين: {}, دائن: {}).",
                idx + 1,
                d,
                c
            ));
        }
        if d > dec!(0) && c > dec!(0) {
            return Err(format!(
                "سطر القيد رقم {} لا يمكن أن يكون مديناً ودائناً في نفس الوقت.",
                idx + 1
            ));
        }
        if d == dec!(0) && c == dec!(0) {
            return Err(format!(
                "سطر القيد رقم {} يحتوي على قيم صفرية في المدين والدائن.",
                idx + 1
            ));
        }

        total_debit += d;
        total_credit += c;
    }

    let total_debit = total_debit.round_dp(2);
    let total_credit = total_credit.round_dp(2);

    if total_debit <= dec!(0) {
        return Err("إجمالي القيد المحاسبي يجب أن يكون أكبر من الصفر.".to_string());
    }

    if total_debit != total_credit {
        return Err(format!(
            "فشل التحقق من توازن القيد المزدوج: مجموع المدين ({}) لا يساوي مجموع الدائن ({}).",
            total_debit, total_credit
        ));
    }

    Ok((total_debit, total_credit))
}

/// بناء سطور القيد المزدوج لفاتورة مبيعات (تدعم الدفع الكاش، التحويل، الآجل، أو الدفع المختلط)
pub fn build_sales_journal_lines(
    invoice_number: &str,
    cash_paid: Decimal,
    bank_and_card_paid: Decimal,
    credit_amount: Decimal,
    total_revenue: Decimal,
    total_cost: Decimal,
) -> Vec<JournalLineSpec> {
    let mut lines = Vec::new();

    if cash_paid > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_CASH_BOX.to_string(),
            debit: cash_paid.round_dp(2),
            credit: dec!(0),
            description: Some(format!("تحصيل نقدي فاتورة {}", invoice_number)),
        });
    }

    if bank_and_card_paid > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_BANK.to_string(),
            debit: bank_and_card_paid.round_dp(2),
            credit: dec!(0),
            description: Some(format!("تحصيل بنكي/تحويل فاتورة {}", invoice_number)),
        });
    }

    if credit_amount > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_RECEIVABLES.to_string(),
            debit: credit_amount.round_dp(2),
            credit: dec!(0),
            description: Some(format!("ذمم عملاء آجل فاتورة {}", invoice_number)),
        });
    }

    lines.push(JournalLineSpec {
        account_code: ACCOUNT_SALES_REVENUE.to_string(),
        debit: dec!(0),
        credit: total_revenue.round_dp(2),
        description: Some(format!("إيراد مبيعات فاتورة {}", invoice_number)),
    });

    if total_cost > dec!(0) {
        let cost = total_cost.round_dp(2);
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_COGS.to_string(),
            debit: cost,
            credit: dec!(0),
            description: Some(format!("تكلفة بضاعة مباعة فاتورة {}", invoice_number)),
        });
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_INVENTORY.to_string(),
            debit: dec!(0),
            credit: cost,
            description: Some(format!("صرف مخزون فاتورة {}", invoice_number)),
        });
    }

    lines
}

/// بناء سطور القيد المزدوج لسند قبض عميل (كاش أو تحويل)
pub fn build_receipt_journal_lines(
    channel: LiquidityChannel,
    amount: Decimal,
    receipt_number: &str,
) -> Vec<JournalLineSpec> {
    let debit_account = match channel {
        LiquidityChannel::CashDrawer => ACCOUNT_CASH_BOX,
        LiquidityChannel::BankTransfer | LiquidityChannel::Card => ACCOUNT_BANK,
    };

    let amt = amount.round_dp(2);
    vec![
        JournalLineSpec {
            account_code: debit_account.to_string(),
            debit: amt,
            credit: dec!(0),
            description: Some(format!("تحصيل سند قبض {}", receipt_number)),
        },
        JournalLineSpec {
            account_code: ACCOUNT_RECEIVABLES.to_string(),
            debit: dec!(0),
            credit: amt,
            description: Some(format!("تخفيض مديونية عميل بسند {}", receipt_number)),
        },
    ]
}

/// حساب إغلاق الوردية: expected_cash = opening_cash + cash_sales + cash_receipts - cash_expenses
pub fn compute_shift_cash_metrics(
    opening_cash: Decimal,
    cash_sales: Decimal,
    cash_receipts: Decimal,
    cash_expenses: Decimal,
    actual_cash: Option<Decimal>,
) -> ShiftCashMetrics {
    let expected_cash = (opening_cash + cash_sales + cash_receipts - cash_expenses).round_dp(2);
    let cash_variance = actual_cash.map(|a| (a.round_dp(2) - expected_cash).round_dp(2));
    ShiftCashMetrics {
        expected_cash,
        cash_variance,
    }
}

/// التحقق من أن كمية المرتجع موجبة ولا تتجاوز الكمية المتاحة للإرجاع
pub fn validate_return_quantity(
    requested_qty: Decimal,
    already_returned_qty: Decimal,
    original_qty: Decimal,
    product_name: &str,
) -> Result<Decimal, String> {
    if requested_qty <= dec!(0) {
        return Err(format!(
            "كمية المرتجع للصنف '{}' يجب أن تكون أكبر من الصفر.",
            product_name
        ));
    }
    let available = (original_qty - already_returned_qty).round_dp(3);
    if requested_qty.round_dp(3) > available {
        return Err(format!(
            "كمية المرتجع المطلوبة للصنف '{}' ({}) تتجاوز الكمية المتاحة للإرجاع ({}).",
            product_name,
            requested_qty.round_dp(3),
            available.max(dec!(0))
        ));
    }
    Ok(requested_qty.round_dp(3))
}

/// بناء سطور القيد المزدوج لمرتجع المبيعات
pub fn build_sales_return_journal_lines(
    return_number: &str,
    refund_method: &str,
    total_amount: Decimal,
    total_cost: Decimal,
) -> Result<Vec<JournalLineSpec>, String> {
    let amt = total_amount.round_dp(2);
    if amt <= dec!(0) {
        return Err("إجمالي مرتجع المبيعات يجب أن يكون أكبر من الصفر.".to_string());
    }

    let credit_account = match refund_method {
        "cash" => ACCOUNT_CASH_BOX,
        "bank_transfer" => ACCOUNT_BANK,
        "credit_offset" => ACCOUNT_RECEIVABLES,
        other => return Err(format!("طريقة تسوية مرتجع غير صالحة: '{}'", other)),
    };

    let mut lines = vec![
        JournalLineSpec {
            account_code: ACCOUNT_SALES_RETURNS.to_string(),
            debit: amt,
            credit: dec!(0),
            description: Some(format!("مردودات مبيعات {}", return_number)),
        },
        JournalLineSpec {
            account_code: credit_account.to_string(),
            debit: dec!(0),
            credit: amt,
            description: Some(format!("تسوية مرتجع مبيعات {}", return_number)),
        },
    ];

    if total_cost > dec!(0) {
        let cost = total_cost.round_dp(2);
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_INVENTORY.to_string(),
            debit: cost,
            credit: dec!(0),
            description: Some(format!("إعادة مخزون مرتجع مبيعات {}", return_number)),
        });
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_COGS.to_string(),
            debit: dec!(0),
            credit: cost,
            description: Some(format!("عكس تكلفة بضاعة مرتجعة {}", return_number)),
        });
    }

    Ok(lines)
}

/// بناء سطور القيد المزدوج لمرتجع المشتريات
pub fn build_purchase_return_journal_lines(
    return_number: &str,
    settlement_method: &str,
    total_amount: Decimal,
) -> Result<Vec<JournalLineSpec>, String> {
    let amt = total_amount.round_dp(2);
    if amt <= dec!(0) {
        return Err("إجمالي مرتجع المشتريات يجب أن يكون أكبر من الصفر.".to_string());
    }

    let debit_account = match settlement_method {
        "cash" => ACCOUNT_CASH_BOX,
        "bank_transfer" => ACCOUNT_BANK,
        "supplier_offset" => ACCOUNT_SUPPLIERS,
        other => return Err(format!("طريقة تسوية مرتجع شراء غير صالحة: '{}'", other)),
    };

    Ok(vec![
        JournalLineSpec {
            account_code: debit_account.to_string(),
            debit: amt,
            credit: dec!(0),
            description: Some(format!("تسوية مرتجع مشتريات {}", return_number)),
        },
        JournalLineSpec {
            account_code: ACCOUNT_INVENTORY.to_string(),
            debit: dec!(0),
            credit: amt,
            description: Some(format!("خصم مخزون مرتجع مشتريات {}", return_number)),
        },
    ])
}

/// حساب عدد القطع المخصومة من المخزون عند البيع بالقطعة أو بالصندوق/الكرتون
pub fn compute_box_deduction_units(
    quantity: Decimal,
    sale_unit: Option<&str>,
    units_per_box: Decimal,
) -> Result<Decimal, String> {
    if quantity <= dec!(0) {
        return Err("الكمية يجب أن تكون أكبر من الصفر.".to_string());
    }
    let unit = sale_unit.unwrap_or("piece").trim();
    match unit {
        "piece" => Ok(quantity.round_dp(3)),
        "box" => {
            if units_per_box <= dec!(0) {
                return Err("معامل التحويل (units_per_box) يجب أن يكون أكبر من الصفر.".to_string());
            }
            Ok((quantity * units_per_box).round_dp(3))
        }
        other => Err(format!("وحدة بيع غير مدعومة: '{}'", other)),
    }
}

/// بناء سطور القيد المزدوج لمصروفات النقل والشحن
pub fn build_transport_expense_journal_lines(
    expense_number: &str,
    channel: LiquidityChannel,
    amount: Decimal,
) -> Result<Vec<JournalLineSpec>, String> {
    let amt = amount.round_dp(2);
    if amt <= dec!(0) {
        return Err("قيمة مصروف النقل يجب أن تكون أكبر من الصفر.".to_string());
    }
    let credit_account = match channel {
        LiquidityChannel::CashDrawer => ACCOUNT_CASH_BOX,
        LiquidityChannel::BankTransfer | LiquidityChannel::Card => ACCOUNT_BANK,
    };
    Ok(vec![
        JournalLineSpec {
            account_code: ACCOUNT_TRANSPORT_EXPENSE.to_string(),
            debit: amt,
            credit: dec!(0),
            description: Some(format!("مصروف نقل وشحن {}", expense_number)),
        },
        JournalLineSpec {
            account_code: credit_account.to_string(),
            debit: dec!(0),
            credit: amt,
            description: Some(format!("سداد مصروف نقل {}", expense_number)),
        },
    ])
}

/// بناء سطور القيد المزدوج لجرد التالف (Write-off)
pub fn build_damaged_inventory_journal_lines(
    record_number: &str,
    total_loss: Decimal,
) -> Result<Vec<JournalLineSpec>, String> {
    let loss = total_loss.round_dp(2);
    if loss <= dec!(0) {
        return Err("قيمة التالف يجب أن تكون أكبر من الصفر.".to_string());
    }
    Ok(vec![
        JournalLineSpec {
            account_code: ACCOUNT_DAMAGED_LOSS.to_string(),
            debit: loss,
            credit: dec!(0),
            description: Some(format!("خسائر تالف مخزون {}", record_number)),
        },
        JournalLineSpec {
            account_code: ACCOUNT_INVENTORY.to_string(),
            debit: dec!(0),
            credit: loss,
            description: Some(format!("تخفيض مخزون تالف {}", record_number)),
        },
    ])
}

/// بناء سطور القيد المزدوج لفاتورة شراء/توريد (كاش / تحويل / آجل)
pub fn build_purchase_credit_journal_lines(
    invoice_number: &str,
    cash_paid: Decimal,
    bank_paid: Decimal,
    credit_amount: Decimal,
    total_amount: Decimal,
) -> Result<Vec<JournalLineSpec>, String> {
    let total = total_amount.round_dp(2);
    if total <= dec!(0) {
        return Err("إجمالي فاتورة الشراء يجب أن يكون أكبر من الصفر.".to_string());
    }
    let mut lines = vec![JournalLineSpec {
        account_code: ACCOUNT_INVENTORY.to_string(),
        debit: total,
        credit: dec!(0),
        description: Some(format!("توريد مخزون فاتورة شراء {}", invoice_number)),
    }];

    if cash_paid > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_CASH_BOX.to_string(),
            debit: dec!(0),
            credit: cash_paid.round_dp(2),
            description: Some(format!("سداد نقدي فاتورة شراء {}", invoice_number)),
        });
    }
    if bank_paid > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_BANK.to_string(),
            debit: dec!(0),
            credit: bank_paid.round_dp(2),
            description: Some(format!("سداد بنكي فاتورة شراء {}", invoice_number)),
        });
    }
    if credit_amount > dec!(0) {
        lines.push(JournalLineSpec {
            account_code: ACCOUNT_SUPPLIERS.to_string(),
            debit: dec!(0),
            credit: credit_amount.round_dp(2),
            description: Some(format!("ذمم موردين آجل فاتورة شراء {}", invoice_number)),
        });
    }
    Ok(lines)
}
