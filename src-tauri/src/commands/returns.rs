use crate::commands::daily_closing::daily_closing_has_activity;
use crate::commands::operations::post_journal_entry_sea;
use crate::db::{connect_sea_orm, ensure_accounting_schema_sea};
use crate::entities::daily_closings::{self, ShiftStatus};
use crate::entities::enums::{InvoiceStatus, ProductType, StockMovementType, TreasuryTxType};
use crate::entities::{
    customers, payment_methods, products, purchase_invoice_items, purchase_invoices,
    purchase_return_items, purchase_returns, sales_invoice_items, sales_invoices,
    sales_return_items, sales_returns, stock_movements, suppliers, treasury_accounts,
    treasury_transactions, warehouse_stock, warehouses,
};
use crate::financial_validator::{
    build_purchase_return_journal_lines, build_sales_return_journal_lines, parse_positive_decimal,
    validate_return_quantity,
};
use chrono::{Local, Utc};
use rust_decimal::Decimal;
use rust_decimal_macros::dec;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, ConnectionTrait, EntityTrait, QueryFilter, QueryOrder,
    QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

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

fn fmt_dec2(d: Decimal) -> String {
    format!("{:.2}", d.round_dp(2))
}

pub(crate) async fn require_open_shift_sea<C: ConnectionTrait>(
    tx: &C,
    requested_shift_id: Option<i32>,
) -> Result<i32, String> {
    let today = Local::now().format("%Y-%m-%d").to_string();
    if let Some(shift_id) = requested_shift_id {
        let dc = daily_closings::Entity::find_by_id(shift_id)
            .one(tx)
            .await
            .map_err(|e| format!("خطأ في التحقق من حالة اليومية: {}", e))?
            .ok_or_else(|| format!("لم يتم العثور على اليومية رقم {}", shift_id))?;

        let bdate = dc
            .business_date
            .clone()
            .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
        if dc.status != ShiftStatus::Open {
            return Err("اليومية مغلقة ولا يمكن تسجيل العملية عليها.".to_string());
        }
        if bdate != today {
            if !daily_closing_has_activity(tx, shift_id).await {
                let mut active: daily_closings::ActiveModel = dc.into();
                active.business_date = Set(Some(today));
                active.opened_at = Set(Local::now().naive_local());
                let _ = active.update(tx).await;
                return Ok(shift_id);
            }
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً.",
                bdate, bdate
            ));
        }
        Ok(shift_id)
    } else if let Some(dc) = daily_closings::Entity::find()
        .filter(daily_closings::Column::Status.eq(ShiftStatus::Open))
        .order_by_desc(daily_closings::Column::Id)
        .one(tx)
        .await
        .map_err(|e| format!("خطأ في البحث عن اليومية النشطة: {}", e))?
    {
        let dc_id = dc.id;
        let bdate = dc
            .business_date
            .clone()
            .unwrap_or_else(|| dc.opened_at.format("%Y-%m-%d").to_string());
        if bdate != today {
            if !daily_closing_has_activity(tx, dc_id).await {
                let mut active: daily_closings::ActiveModel = dc.into();
                active.business_date = Set(Some(today));
                active.opened_at = Set(Local::now().naive_local());
                let _ = active.update(tx).await;
                return Ok(dc_id);
            }
            return Err(format!(
                "توجد يومية سابقة مفتوحة بتاريخ {}. يرجى إغلاق يومية {} أولاً.",
                bdate, bdate
            ));
        }
        Ok(dc_id)
    } else {
        let created = daily_closings::ActiveModel {
            business_date: Set(Some(today)),
            opening_cash_balance: Set(dec!(0.00)),
            status: Set(ShiftStatus::Open),
            ..Default::default()
        }
        .insert(tx)
        .await
        .map_err(|e| format!("تعذر فتح يومية اليوم تلقائياً: {}", e))?;
        Ok(created.id)
    }
}

// ==========================================
// 1. مرتجع المبيعات (Sales Return — SeaORM)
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

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة مرتجع المبيعات: {}", e))?;

    let shift_id = require_open_shift_sea(&tx, req.daily_closing_id).await?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
            .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?
            .id,
    };

    struct ResolvedReturnItem {
        product_id: i32,
        product_name: String,
        product_type: ProductType,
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

        let prod = products::Entity::find_by_id(item.product_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود.", item.product_id))?;

        let product_name = prod.name;
        let product_type = prod.product_type;
        let unit_cost = prod.cost_price;

        if let Some(orig_id) = req.original_invoice_id {
            let sold_items = sales_invoice_items::Entity::find()
                .filter(sales_invoice_items::Column::InvoiceId.eq(orig_id))
                .filter(sales_invoice_items::Column::ProductId.eq(item.product_id))
                .all(&tx)
                .await
                .map_err(|e| format!("خطأ في فحص الفاتورة الأصلية: {}", e))?;
            let orig_qty: Decimal = sold_items.iter().map(|i| i.quantity).sum();

            let prev_returns = sales_returns::Entity::find()
                .filter(sales_returns::Column::OriginalInvoiceId.eq(orig_id))
                .all(&tx)
                .await
                .map_err(|e| format!("خطأ في فحص المرتجعات السابقة: {}", e))?;
            let prev_ids: Vec<i32> = prev_returns.iter().map(|r| r.id).collect();
            let already_ret: Decimal = if prev_ids.is_empty() {
                dec!(0)
            } else {
                sales_return_items::Entity::find()
                    .filter(sales_return_items::Column::SalesReturnId.is_in(prev_ids))
                    .filter(sales_return_items::Column::ProductId.eq(item.product_id))
                    .all(&tx)
                    .await
                    .map_err(|e| format!("خطأ في فحص بنود المرتجعات السابقة: {}", e))?
                    .iter()
                    .map(|ri| ri.quantity)
                    .sum()
            };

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

    let inserted_ret = sales_returns::ActiveModel {
        return_number: Set(return_number.clone()),
        original_invoice_id: Set(req.original_invoice_id),
        customer_id: Set(req.customer_id),
        warehouse_id: Set(warehouse_id),
        daily_closing_id: Set(shift_id),
        refund_method: Set(req.refund_method.clone()),
        total_amount: Set(total_amount),
        reference_number: Set(req.reference_number.clone()),
        notes: Set(req.notes.clone()),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ مرتجع المبيعات: {}", e))?;

    let return_id = inserted_ret.id;
    let now_naive = Local::now().naive_local();

    for item in &resolved {
        sales_return_items::ActiveModel {
            sales_return_id: Set(return_id),
            product_id: Set(item.product_id),
            quantity: Set(item.quantity),
            unit_cost: Set(item.unit_cost),
            unit_price: Set(item.unit_price),
            line_total: Set(item.line_total),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ بند مرتجع المبيعات: {}", e))?;

        if item.product_type != ProductType::Service {
            let existing_stock = warehouse_stock::Entity::find()
                .filter(warehouse_stock::Column::WarehouseId.eq(warehouse_id))
                .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
                .one(&tx)
                .await
                .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?;

            let new_qty = match existing_stock {
                Some(st) => {
                    let updated = (st.quantity + item.quantity).round_dp(3);
                    let mut active: warehouse_stock::ActiveModel = st.into();
                    active.quantity = Set(updated);
                    active.updated_at = Set(now_naive);
                    active
                        .update(&tx)
                        .await
                        .map_err(|e| format!("فشل تحديث المخزون: {}", e))?;
                    updated
                }
                None => {
                    warehouse_stock::ActiveModel {
                        warehouse_id: Set(warehouse_id),
                        product_id: Set(item.product_id),
                        quantity: Set(item.quantity),
                        updated_at: Set(now_naive),
                        ..Default::default()
                    }
                    .insert(&tx)
                    .await
                    .map_err(|e| format!("فشل إضافة رصيد مخزون للمرتجع: {}", e))?;
                    item.quantity
                }
            };

            stock_movements::ActiveModel {
                warehouse_id: Set(warehouse_id),
                product_id: Set(item.product_id),
                movement_type: Set(StockMovementType::ReturnIn),
                quantity_change: Set(item.quantity),
                quantity_after: Set(new_qty),
                reference_type: Set(Some("sales_return".to_string())),
                reference_id: Set(Some(return_id)),
                notes: Set(Some(format!(
                    "مرتجع مبيعات {} ({})",
                    return_number, item.product_name
                ))),
                created_by_user_id: Set(req.created_by_user_id),
                ..Default::default()
            }
            .insert(&tx)
            .await
            .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
        }
    }

    if req.refund_method == "credit_offset" {
        let customer_id = req.customer_id.ok_or_else(|| {
            "تسوية المرتجع من رصيد العميل تتطلب تحديد العميل.".to_string()
        })?;
        let cust = customers::Entity::find_by_id(customer_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة دين العميل: {}", e))?
            .ok_or_else(|| "العميل غير موجود.".to_string())?;
        let new_debt = (cust.current_debt - total_amount).max(dec!(0)).round_dp(2);
        let mut active_cust: customers::ActiveModel = cust.into();
        active_cust.current_debt = Set(new_debt);
        active_cust
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث رصيد العميل: {}", e))?;
    } else {
        let pm = payment_methods::Entity::find()
            .filter(payment_methods::Column::Code.eq(&req.refund_method))
            .filter(payment_methods::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب طريقة الدفع: {}", e))?
            .ok_or_else(|| format!("طريقة الدفع '{}' غير مفعلة.", req.refund_method))?;

        let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب الخزينة: {}", e))?
            .ok_or_else(|| "حساب الخزينة غير موجود.".to_string())?;

        let ta_id = ta.id;
        let new_bal = (ta.balance - total_amount).round_dp(2);
        let mut active_ta: treasury_accounts::ActiveModel = ta.into();
        active_ta.balance = Set(new_bal);
        active_ta.updated_at = Set(now_naive);
        active_ta
            .update(&tx)
            .await
            .map_err(|e| format!("فشل خصم مبلغ المرتجع من الخزينة: {}", e))?;

        treasury_transactions::ActiveModel {
            treasury_account_id: Set(ta_id),
            payment_method_id: Set(Some(pm.id)),
            daily_closing_id: Set(Some(shift_id)),
            tx_type: Set(TreasuryTxType::Outflow),
            category: Set("sales_return".to_string()),
            amount: Set(total_amount),
            balance_after: Set(new_bal),
            reference_type: Set(Some("sales_return".to_string())),
            reference_id: Set(Some(return_id)),
            external_ref_number: Set(req.reference_number.clone()),
            description: Set(Some(format!("رد مبلغ مرتجع مبيعات {}", return_number))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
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
    let journal_entry_id = post_journal_entry_sea(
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
        total_amount: fmt_dec2(total_amount),
        refund_method: req.refund_method,
    })
}

// ==========================================
// 2. مرتجع المشتريات (Purchase Return — SeaORM)
// ==========================================

pub async fn create_purchase_return_db(
    req: CreatePurchaseReturnRequest,
) -> Result<CreatePurchaseReturnResult, String> {
    if req.items.is_empty() {
        return Err("لا يمكن اعتماد مرتجع مشتريات بدون أصناف.".to_string());
    }

    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("فشل بدء معاملة مرتجع المشتريات: {}", e))?;

    let warehouse_id = match req.warehouse_id {
        Some(id) => id,
        None => warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب المخزن: {}", e))?
            .ok_or_else(|| "لا يوجد مخزن مفعّل.".to_string())?
            .id,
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

        let prod = products::Entity::find_by_id(item.product_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة الصنف: {}", e))?
            .ok_or_else(|| format!("الصنف رقم {} غير موجود.", item.product_id))?;
        let product_name = prod.name;

        if let Some(orig_id) = req.original_purchase_id {
            let pur_items = purchase_invoice_items::Entity::find()
                .filter(purchase_invoice_items::Column::PurchaseInvoiceId.eq(orig_id))
                .filter(purchase_invoice_items::Column::ProductId.eq(item.product_id))
                .all(&tx)
                .await
                .map_err(|e| format!("خطأ في فحص فاتورة الشراء الأصلية: {}", e))?;
            let orig_qty: Decimal = pur_items.iter().map(|i| i.quantity).sum();

            let prev_rets = purchase_returns::Entity::find()
                .filter(purchase_returns::Column::OriginalPurchaseId.eq(orig_id))
                .all(&tx)
                .await
                .map_err(|e| format!("خطأ في فحص مرتجعات الشراء السابقة: {}", e))?;
            let prev_ids: Vec<i32> = prev_rets.iter().map(|r| r.id).collect();
            let already_ret: Decimal = if prev_ids.is_empty() {
                dec!(0)
            } else {
                purchase_return_items::Entity::find()
                    .filter(purchase_return_items::Column::PurchaseReturnId.is_in(prev_ids))
                    .filter(purchase_return_items::Column::ProductId.eq(item.product_id))
                    .all(&tx)
                    .await
                    .map_err(|e| format!("خطأ في فحص بنود مرتجعات الشراء السابقة: {}", e))?
                    .iter()
                    .map(|ri| ri.quantity)
                    .sum()
            };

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

    let inserted_ret = purchase_returns::ActiveModel {
        return_number: Set(return_number.clone()),
        original_purchase_id: Set(req.original_purchase_id),
        supplier_id: Set(req.supplier_id),
        warehouse_id: Set(warehouse_id),
        settlement_method: Set(req.settlement_method.clone()),
        total_amount: Set(total_amount),
        reference_number: Set(req.reference_number.clone()),
        notes: Set(req.notes.clone()),
        created_by_user_id: Set(req.created_by_user_id),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ مرتجع المشتريات: {}", e))?;

    let return_id = inserted_ret.id;
    let now_naive = Local::now().naive_local();

    for item in &resolved {
        purchase_return_items::ActiveModel {
            purchase_return_id: Set(return_id),
            product_id: Set(item.product_id),
            quantity: Set(item.quantity),
            unit_cost: Set(item.unit_cost),
            line_total: Set(item.line_total),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ بند مرتجع المشتريات: {}", e))?;

        let st = warehouse_stock::Entity::find()
            .filter(warehouse_stock::Column::WarehouseId.eq(warehouse_id))
            .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة المخزون: {}", e))?
            .ok_or_else(|| format!("لا يوجد رصيد مخزني للصنف '{}'.", item.product_name))?;

        let cur = st.quantity;
        let new_qty = (cur - item.quantity).round_dp(3);
        if new_qty < dec!(0) {
            return Err(format!(
                "رصيد المخزون غير كافٍ لإرجاع '{}' للمورد (المتاح: {}).",
                item.product_name, cur
            ));
        }

        let mut active_st: warehouse_stock::ActiveModel = st.into();
        active_st.quantity = Set(new_qty);
        active_st.updated_at = Set(now_naive);
        active_st
            .update(&tx)
            .await
            .map_err(|e| format!("فشل خصم المخزون لمرتجع الشراء: {}", e))?;

        stock_movements::ActiveModel {
            warehouse_id: Set(warehouse_id),
            product_id: Set(item.product_id),
            movement_type: Set(StockMovementType::ReturnOut),
            quantity_change: Set(-item.quantity),
            quantity_after: Set(new_qty),
            reference_type: Set(Some("purchase_return".to_string())),
            reference_id: Set(Some(return_id)),
            notes: Set(Some(format!(
                "مرتجع مشتريات {} ({})",
                return_number, item.product_name
            ))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if req.settlement_method == "supplier_offset" {
        let supplier_id = req.supplier_id.ok_or_else(|| {
            "تسوية مرتجع المشتريات من حساب المورد تتطلب تحديد المورد.".to_string()
        })?;
        let sup = suppliers::Entity::find_by_id(supplier_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في قراءة رصيد المورد: {}", e))?
            .ok_or_else(|| "المورد غير موجود.".to_string())?;
        let new_bal = (sup.current_balance - total_amount)
            .max(dec!(0))
            .round_dp(2);
        let mut active_sup: suppliers::ActiveModel = sup.into();
        active_sup.current_balance = Set(new_bal);
        active_sup
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
    } else {
        let pm = payment_methods::Entity::find()
            .filter(payment_methods::Column::Code.eq(&req.settlement_method))
            .filter(payment_methods::Column::IsActive.eq(true))
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب طريقة التسوية: {}", e))?
            .ok_or_else(|| format!("طريقة التسوية '{}' غير مفعلة.", req.settlement_method))?;

        let ta = treasury_accounts::Entity::find_by_id(pm.treasury_account_id)
            .one(&tx)
            .await
            .map_err(|e| format!("خطأ في جلب الخزينة: {}", e))?
            .ok_or_else(|| "حساب الخزينة غير موجود.".to_string())?;

        let ta_id = ta.id;
        let new_bal = (ta.balance + total_amount).round_dp(2);
        let mut active_ta: treasury_accounts::ActiveModel = ta.into();
        active_ta.balance = Set(new_bal);
        active_ta.updated_at = Set(now_naive);
        active_ta
            .update(&tx)
            .await
            .map_err(|e| format!("فشل إضافة استرداد المشتريات للخزينة: {}", e))?;

        treasury_transactions::ActiveModel {
            treasury_account_id: Set(ta_id),
            payment_method_id: Set(Some(pm.id)),
            tx_type: Set(TreasuryTxType::Inflow),
            category: Set("purchase_return".to_string()),
            amount: Set(total_amount),
            balance_after: Set(new_bal),
            reference_type: Set(Some("purchase_return".to_string())),
            reference_id: Set(Some(return_id)),
            external_ref_number: Set(req.reference_number.clone()),
            description: Set(Some(format!(
                "استرداد نقدي لمرتجع مشتريات {}",
                return_number
            ))),
            created_by_user_id: Set(req.created_by_user_id),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة لمرتجع المشتريات: {}", e))?;
    }

    let je_number = format!("JE-PRET-{}", now_ts);
    let journal_lines = build_purchase_return_journal_lines(
        &return_number,
        &req.settlement_method,
        total_amount,
    )?;
    let journal_entry_id = post_journal_entry_sea(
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
        total_amount: fmt_dec2(total_amount),
        settlement_method: req.settlement_method,
    })
}

pub async fn get_returns_bootstrap_data_db() -> Result<ReturnsBootstrapData, String> {
    ensure_accounting_schema_sea().await?;
    let db = connect_sea_orm().await?;

    let cust_map: HashMap<i32, String> = customers::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|c| (c.id, c.name))
        .collect();

    let sup_models = suppliers::Entity::find()
        .filter(suppliers::Column::IsActive.eq(true))
        .order_by_asc(suppliers::Column::Name)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب الموردين: {}", e))?;
    let sup_map: HashMap<i32, String> = sup_models
        .iter()
        .map(|s| (s.id, s.name.clone()))
        .collect();

    let sales_models = sales_invoices::Entity::find()
        .filter(sales_invoices::Column::Status.ne(InvoiceStatus::Cancelled))
        .order_by_desc(sales_invoices::Column::Id)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب فواتير المبيعات: {}", e))?;

    let purchase_models = purchase_invoices::Entity::find()
        .filter(purchase_invoices::Column::Status.ne(InvoiceStatus::Cancelled))
        .order_by_desc(purchase_invoices::Column::Id)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب فواتير المشتريات: {}", e))?;

    let srets = sales_returns::Entity::find()
        .order_by_desc(sales_returns::Column::CreatedAt)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب مرتجعات المبيعات: {}", e))?;

    let prets = purchase_returns::Entity::find()
        .order_by_desc(purchase_returns::Column::CreatedAt)
        .limit(30)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب مرتجعات المشتريات: {}", e))?;

    let mut combined: Vec<(chrono::DateTime<chrono::FixedOffset>, ReturnRecordDto)> =
        Vec::with_capacity(srets.len() + prets.len());
    for sr in srets {
        combined.push((
            sr.created_at,
            ReturnRecordDto {
                id: sr.id,
                return_number: sr.return_number,
                return_type: "sales".to_string(),
                party_name: sr.customer_id.and_then(|cid| cust_map.get(&cid).cloned()),
                method: sr.refund_method,
                total_amount: fmt_dec2(sr.total_amount),
                created_at: sr.created_at.to_rfc3339(),
                notes: sr.notes,
            },
        ));
    }
    for pr in prets {
        combined.push((
            pr.created_at,
            ReturnRecordDto {
                id: pr.id,
                return_number: pr.return_number,
                return_type: "purchase".to_string(),
                party_name: pr.supplier_id.and_then(|sid| sup_map.get(&sid).cloned()),
                method: pr.settlement_method,
                total_amount: fmt_dec2(pr.total_amount),
                created_at: pr.created_at.to_rfc3339(),
                notes: pr.notes,
            },
        ));
    }
    combined.sort_by(|a, b| b.0.cmp(&a.0));
    let recent_returns: Vec<ReturnRecordDto> =
        combined.into_iter().take(30).map(|(_, dto)| dto).collect();

    Ok(ReturnsBootstrapData {
        sales_invoices: sales_models
            .into_iter()
            .map(|si| InvoiceForReturnDto {
                id: si.id,
                invoice_number: si.invoice_number,
                party_id: si.customer_id,
                party_name: si.customer_id.and_then(|cid| cust_map.get(&cid).cloned()),
                total_amount: fmt_dec2(si.total_amount),
                created_at: si.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
            })
            .collect(),
        purchase_invoices: purchase_models
            .into_iter()
            .map(|pi| InvoiceForReturnDto {
                id: pi.id,
                invoice_number: pi.invoice_number,
                party_id: pi.supplier_id,
                party_name: pi.supplier_id.and_then(|sid| sup_map.get(&sid).cloned()),
                total_amount: fmt_dec2(pi.total_amount),
                created_at: pi.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
            })
            .collect(),
        suppliers: sup_models
            .into_iter()
            .map(|s| SupplierDto {
                id: s.id,
                name: s.name,
                current_balance: fmt_dec2(s.current_balance),
            })
            .collect(),
        recent_returns,
    })
}
