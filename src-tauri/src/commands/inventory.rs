use crate::db::connect_sea_orm;
use crate::entities::enums::{
    InvoiceStatus, PeriodicInventoryStatus, ProductType, StockMovementType, TreasuryTxType,
};
use crate::entities::{
    categories, periodic_inventories, periodic_inventory_items, products, purchase_invoice_items,
    purchase_invoices, stock_movements, suppliers, treasury_accounts, treasury_transactions,
    warehouse_stock, warehouses,
};
use chrono::Local;
use rust_decimal::Decimal;
use sea_orm::sea_query::OnConflict;
use sea_orm::{
    ActiveModelTrait, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::str::FromStr;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryProductDto {
    pub id: i32,
    pub sku: String,
    pub barcode: Option<String>,
    pub oem_number: Option<String>,
    pub name: String,
    pub product_type: String,
    pub viscosity_grade: Option<String>,
    pub unit: String,
    pub cost_price: String,
    pub selling_price: String,
    pub units_per_box: String,
    pub box_selling_price: Option<String>,
    pub min_stock_alert: String,
    pub category_id: Option<i32>,
    pub category_name: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryCategoryDto {
    pub id: i32,
    pub name: String,
    pub description: Option<String>,
    pub is_active: bool,
    pub products_count: i64,
    pub items_count: i64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCategoryInput {
    pub name: String,
    pub description: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventorySupplierDto {
    pub id: i32,
    pub name: String,
    pub phone: Option<String>,
    pub company_name: Option<String>,
    pub current_balance: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryWarehouseDto {
    pub id: i32,
    pub code: String,
    pub name: String,
    pub is_main: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryStockDto {
    pub warehouse_id: i32,
    pub product_id: i32,
    pub quantity: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryPurchaseInvoiceItemDto {
    pub product_name: String,
    pub sku: String,
    pub quantity: String,
    pub unit_cost: String,
    pub line_total: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryPurchaseInvoiceDto {
    pub id: i32,
    pub invoice_number: String,
    pub supplier_name: String,
    pub warehouse_name: String,
    pub items_summary: String,
    pub items: Vec<InventoryPurchaseInvoiceItemDto>,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InventoryWorkspaceDataDto {
    pub products: Vec<InventoryProductDto>,
    pub suppliers: Vec<InventorySupplierDto>,
    pub warehouses: Vec<InventoryWarehouseDto>,
    pub stocks: Vec<InventoryStockDto>,
    pub purchase_invoices: Vec<InventoryPurchaseInvoiceDto>,
    pub categories: Vec<InventoryCategoryDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateProductInput {
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub product_type: String,
    pub oem_number: Option<String>,
    pub viscosity_grade: Option<String>,
    pub unit: Option<String>,
    pub cost_price: String,
    pub selling_price: String,
    pub units_per_box: Option<String>,
    pub box_selling_price: Option<String>,
    pub min_stock_alert: Option<String>,
    pub category_id: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProductInput {
    pub id: i32,
    pub sku: String,
    pub barcode: Option<String>,
    pub name: String,
    pub product_type: String,
    pub oem_number: Option<String>,
    pub viscosity_grade: Option<String>,
    pub unit: Option<String>,
    pub cost_price: String,
    pub selling_price: String,
    pub units_per_box: Option<String>,
    pub box_selling_price: Option<String>,
    pub min_stock_alert: Option<String>,
    pub stock_quantity: Option<String>,
    pub category_id: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateSupplierInput {
    pub name: String,
    pub phone: Option<String>,
    pub company_name: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PurchaseItemInput {
    pub product_id: i32,
    pub quantity: f64,
    pub unit_cost: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreatePurchaseInvoiceInput {
    pub invoice_number: String,
    pub supplier_id: Option<i32>,
    pub warehouse_id: i32,
    pub paid_amount: Option<f64>,
    pub items: Vec<PurchaseItemInput>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PeriodicCountItemInput {
    pub product_id: i32,
    pub actual_quantity: f64,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConductPeriodicInventoryInput {
    pub warehouse_id: i32,
    pub items: Vec<PeriodicCountItemInput>,
    pub notes: Option<String>,
}

fn parse_decimal_or_zero(raw: &str) -> Decimal {
    Decimal::from_str(raw.trim()).unwrap_or(Decimal::ZERO)
}

fn fmt_dec2(d: Decimal) -> String {
    format!("{:.2}", d.round_dp(2))
}

fn fmt_dec3(d: Decimal) -> String {
    format!("{:.3}", d.round_dp(3))
}

fn product_model_to_dto(
    p: products::Model,
    cat_map: &HashMap<i32, String>,
) -> InventoryProductDto {
    let category_name = p.category_id.and_then(|cid| cat_map.get(&cid).cloned());
    InventoryProductDto {
        id: p.id,
        sku: p.sku,
        barcode: p.barcode,
        oem_number: p.oem_number,
        name: p.name,
        product_type: p.product_type.as_str().to_string(),
        viscosity_grade: p.viscosity_grade,
        unit: p.unit,
        cost_price: fmt_dec2(p.cost_price),
        selling_price: fmt_dec2(p.selling_price),
        units_per_box: fmt_dec3(p.units_per_box),
        box_selling_price: p.box_selling_price.map(fmt_dec2),
        min_stock_alert: fmt_dec2(p.min_stock_alert),
        category_id: p.category_id,
        category_name,
    }
}

pub async fn inventory_fetch_workspace_data_db() -> Result<InventoryWorkspaceDataDto, String> {
    let db = connect_sea_orm().await?;

    // التأكد من وجود المخزن الرئيسي على الأقل عند أول استخدام
    let mut wh_models = warehouses::Entity::find()
        .filter(warehouses::Column::IsActive.eq(true))
        .order_by_desc(warehouses::Column::IsMain)
        .order_by_asc(warehouses::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب قائمة المخازن: {}", e))?;

    if wh_models.is_empty() {
        let main_wh = warehouses::ActiveModel {
            code: Set("WH_MAIN".to_string()),
            name: Set("المخزن الرئيسي".to_string()),
            is_main: Set(true),
            is_active: Set(true),
            ..Default::default()
        };
        if let Ok(inserted) = main_wh.insert(&db).await {
            wh_models.push(inserted);
        }
    }

    let cat_models = categories::Entity::find()
        .order_by_desc(categories::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب قائمة التصنيفات: {}", e))?;
    let cat_name_map: HashMap<i32, String> =
        cat_models.iter().map(|c| (c.id, c.name.clone())).collect();

    let all_prod_models = products::Entity::find()
        .order_by_desc(products::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب قائمة الأصناف: {}", e))?;

    let mut prod_lookup: HashMap<i32, (String, String)> = HashMap::with_capacity(all_prod_models.len());
    let mut cat_active_counts: HashMap<i32, i64> = HashMap::new();
    let mut products_dto = Vec::new();

    for p in all_prod_models {
        prod_lookup.insert(p.id, (p.name.clone(), p.sku.clone()));
        if p.is_active {
            if let Some(cid) = p.category_id {
                *cat_active_counts.entry(cid).or_insert(0) += 1;
            }
            products_dto.push(product_model_to_dto(p, &cat_name_map));
        }
    }

    let sup_models = suppliers::Entity::find()
        .filter(suppliers::Column::IsActive.eq(true))
        .order_by_desc(suppliers::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب قائمة الموردين: {}", e))?;

    let sup_name_map: HashMap<i32, String> =
        sup_models.iter().map(|s| (s.id, s.name.clone())).collect();
    let suppliers_dto: Vec<InventorySupplierDto> = sup_models
        .into_iter()
        .map(|s| InventorySupplierDto {
            id: s.id,
            name: s.name,
            phone: s.phone,
            company_name: s.company_name,
            current_balance: fmt_dec2(s.current_balance),
        })
        .collect();

    let wh_name_map: HashMap<i32, String> =
        wh_models.iter().map(|w| (w.id, w.name.clone())).collect();
    let warehouses_dto: Vec<InventoryWarehouseDto> = wh_models
        .into_iter()
        .map(|w| InventoryWarehouseDto {
            id: w.id,
            code: w.code,
            name: w.name,
            is_main: w.is_main,
        })
        .collect();

    let stock_models = warehouse_stock::Entity::find()
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب أرصدة المخزون: {}", e))?;
    let stocks_dto: Vec<InventoryStockDto> = stock_models
        .into_iter()
        .map(|st| InventoryStockDto {
            warehouse_id: st.warehouse_id,
            product_id: st.product_id,
            quantity: fmt_dec3(st.quantity),
        })
        .collect();

    let pi_models = purchase_invoices::Entity::find()
        .order_by_desc(purchase_invoices::Column::Id)
        .limit(100)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب فواتير المشتريات: {}", e))?;

    let pi_ids: Vec<i32> = pi_models.iter().map(|pi| pi.id).collect();
    let pi_item_models = if pi_ids.is_empty() {
        Vec::new()
    } else {
        purchase_invoice_items::Entity::find()
            .filter(purchase_invoice_items::Column::PurchaseInvoiceId.is_in(pi_ids))
            .order_by_asc(purchase_invoice_items::Column::Id)
            .all(&db)
            .await
            .unwrap_or_default()
    };

    let mut purchase_items_map: HashMap<i32, Vec<InventoryPurchaseInvoiceItemDto>> = HashMap::new();
    for item in pi_item_models {
        let (pname, psku) = prod_lookup
            .get(&item.product_id)
            .cloned()
            .unwrap_or_else(|| ("صنف".to_string(), String::new()));
        purchase_items_map
            .entry(item.purchase_invoice_id)
            .or_default()
            .push(InventoryPurchaseInvoiceItemDto {
                product_name: pname,
                sku: psku,
                quantity: fmt_dec3(item.quantity),
                unit_cost: fmt_dec2(item.unit_cost),
                line_total: fmt_dec2(item.line_total),
            });
    }

    let purchase_invoices_dto: Vec<InventoryPurchaseInvoiceDto> = pi_models
        .into_iter()
        .map(|pi| {
            let items = purchase_items_map.remove(&pi.id).unwrap_or_default();
            let items_summary = if items.is_empty() {
                "—".to_string()
            } else {
                items
                    .iter()
                    .map(|it| format!("{} × {}", it.product_name, it.quantity))
                    .collect::<Vec<_>>()
                    .join("، ")
            };
            let supplier_name = pi
                .supplier_id
                .and_then(|sid| sup_name_map.get(&sid).cloned())
                .unwrap_or_else(|| "مورد عام".to_string());
            let warehouse_name = wh_name_map
                .get(&pi.warehouse_id)
                .cloned()
                .unwrap_or_else(|| "المخزن الرئيسي".to_string());

            InventoryPurchaseInvoiceDto {
                id: pi.id,
                invoice_number: pi.invoice_number,
                supplier_name,
                warehouse_name,
                items_summary,
                items,
                total_amount: fmt_dec2(pi.total_amount),
                paid_amount: fmt_dec2(pi.paid_amount),
                remaining_amount: fmt_dec2(pi.remaining_amount),
                status: pi.status.as_str().to_string(),
                created_at: pi.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
            }
        })
        .collect();

    let categories_dto: Vec<InventoryCategoryDto> = cat_models
        .into_iter()
        .map(|c| {
            let cnt = *cat_active_counts.get(&c.id).unwrap_or(&0);
            InventoryCategoryDto {
                id: c.id,
                name: c.name,
                description: c.description,
                is_active: c.is_active,
                products_count: cnt,
                items_count: cnt,
            }
        })
        .collect();

    Ok(InventoryWorkspaceDataDto {
        products: products_dto,
        suppliers: suppliers_dto,
        warehouses: warehouses_dto,
        stocks: stocks_dto,
        purchase_invoices: purchase_invoices_dto,
        categories: categories_dto,
    })
}

pub async fn inventory_create_product_db(
    input: CreateProductInput,
) -> Result<InventoryProductDto, String> {
    let sku = input.sku.trim().to_string();
    let name = input.name.trim().to_string();
    if sku.is_empty() || name.is_empty() {
        return Err("رمز الصنف (SKU) واسم الصنف حقول مطلوبة.".to_string());
    }

    let ptype = ProductType::from_str_or_oil(&input.product_type);
    let cost_dec = parse_decimal_or_zero(&input.cost_price).round_dp(2);
    let sell_dec = parse_decimal_or_zero(&input.selling_price).round_dp(2);
    let min_alert_dec = input
        .min_stock_alert
        .as_deref()
        .map(parse_decimal_or_zero)
        .unwrap_or_else(|| Decimal::from(5))
        .round_dp(2);

    let unit = input
        .unit
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("piece")
        .to_string();

    let oem_opt = input
        .oem_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let visc_opt = input
        .viscosity_grade
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let barcode_opt = input
        .barcode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let units_per_box_dec = input
        .units_per_box
        .as_deref()
        .map(parse_decimal_or_zero)
        .filter(|d| *d > Decimal::ZERO)
        .unwrap_or_else(|| Decimal::from(1))
        .round_dp(3);
    let box_price_opt = input
        .box_selling_price
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| parse_decimal_or_zero(s).round_dp(2));

    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة إضافة الصنف: {}", e))?;

    let inserted = products::ActiveModel {
        sku: Set(sku),
        barcode: Set(barcode_opt),
        name: Set(name),
        product_type: Set(ptype),
        oem_number: Set(oem_opt),
        viscosity_grade: Set(visc_opt),
        unit: Set(unit),
        cost_price: Set(cost_dec),
        selling_price: Set(sell_dec),
        units_per_box: Set(units_per_box_dec),
        box_selling_price: Set(box_price_opt),
        min_stock_alert: Set(min_alert_dec),
        category_id: Set(input.category_id),
        is_active: Set(true),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ الصنف في قاعدة البيانات: {}", e))?;

    // تهيئة رصيد الصنف (0.000) في المخزن الرئيسي إن وجد
    if let Ok(Some(main_wh)) = warehouses::Entity::find()
        .filter(warehouses::Column::IsActive.eq(true))
        .order_by_desc(warehouses::Column::IsMain)
        .order_by_asc(warehouses::Column::Id)
        .one(&tx)
        .await
    {
        let stock_row = warehouse_stock::ActiveModel {
            warehouse_id: Set(main_wh.id),
            product_id: Set(inserted.id),
            quantity: Set(Decimal::ZERO),
            ..Default::default()
        };
        let _ = warehouse_stock::Entity::insert(stock_row)
            .on_conflict(
                OnConflict::columns([
                    warehouse_stock::Column::WarehouseId,
                    warehouse_stock::Column::ProductId,
                ])
                .do_nothing()
                .to_owned(),
            )
            .do_nothing()
            .exec(&tx)
            .await;
    }

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت معاملة إضافة الصنف: {}", e))?;

    Ok(product_model_to_dto(inserted, &HashMap::new()))
}

pub async fn inventory_create_supplier_db(
    input: CreateSupplierInput,
) -> Result<InventorySupplierDto, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("اسم المورد مطلوب.".to_string());
    }
    let phone = input
        .phone
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let company = input
        .company_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let db = connect_sea_orm().await?;
    let inserted = suppliers::ActiveModel {
        name: Set(name),
        phone: Set(phone),
        company_name: Set(company),
        is_active: Set(true),
        ..Default::default()
    }
    .insert(&db)
    .await
    .map_err(|e| format!("فشل حفظ المورد: {}", e))?;

    Ok(InventorySupplierDto {
        id: inserted.id,
        name: inserted.name,
        phone: inserted.phone,
        company_name: inserted.company_name,
        current_balance: fmt_dec2(inserted.current_balance),
    })
}

pub async fn inventory_create_purchase_invoice_db(
    input: CreatePurchaseInvoiceInput,
) -> Result<i32, String> {
    if input.items.is_empty() {
        return Err("لا يمكن حفظ فاتورة مشتريات بدون أصناف.".to_string());
    }

    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة المشتريات: {}", e))?;

    let mut total_dec = Decimal::ZERO;
    for item in &input.items {
        if item.product_id <= 0 || item.quantity <= 0.0 || item.unit_cost < 0.0 {
            return Err("تحقق من اختيار الصنف وإدخال كمية وتكلفة صالحة.".to_string());
        }
        let qty = Decimal::from_str(&format!("{:.3}", item.quantity)).unwrap_or(Decimal::ZERO);
        let cost = Decimal::from_str(&format!("{:.2}", item.unit_cost)).unwrap_or(Decimal::ZERO);
        total_dec += (qty * cost).round_dp(2);
    }

    let paid_dec = Decimal::from_str(&format!("{:.2}", input.paid_amount.unwrap_or(0.0).max(0.0)))
        .unwrap_or(Decimal::ZERO)
        .min(total_dec);
    let remaining_dec = (total_dec - paid_dec).round_dp(2);
    let status = if remaining_dec == Decimal::ZERO {
        InvoiceStatus::Completed
    } else if paid_dec > Decimal::ZERO {
        InvoiceStatus::Partial
    } else {
        InvoiceStatus::Credit
    };

    let inv_num = input.invoice_number.trim().to_string();
    let inserted_inv = purchase_invoices::ActiveModel {
        invoice_number: Set(inv_num.clone()),
        supplier_id: Set(input.supplier_id),
        warehouse_id: Set(input.warehouse_id),
        status: Set(status),
        total_amount: Set(total_dec),
        paid_amount: Set(paid_dec),
        remaining_amount: Set(remaining_dec),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل إنشاء فاتورة المشتريات: {}", e))?;

    let invoice_id = inserted_inv.id;
    let now_naive = Local::now().naive_local();

    for item in &input.items {
        let qty = Decimal::from_str(&format!("{:.3}", item.quantity)).unwrap_or(Decimal::ZERO);
        let cost = Decimal::from_str(&format!("{:.2}", item.unit_cost)).unwrap_or(Decimal::ZERO);
        let line_total = (qty * cost).round_dp(2);

        purchase_invoice_items::ActiveModel {
            purchase_invoice_id: Set(invoice_id),
            product_id: Set(item.product_id),
            quantity: Set(qty),
            unit_cost: Set(cost),
            line_total: Set(line_total),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل إضافة بند المشتريات: {}", e))?;

        let existing_stock = warehouse_stock::Entity::find()
            .filter(warehouse_stock::Column::WarehouseId.eq(input.warehouse_id))
            .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
            .one(&tx)
            .await
            .map_err(|e| format!("فشل قراءة رصيد المخزن: {}", e))?;

        let qty_after = match existing_stock {
            Some(st) => {
                let next_qty = (st.quantity + qty).round_dp(3);
                let mut active: warehouse_stock::ActiveModel = st.into();
                active.quantity = Set(next_qty);
                active.updated_at = Set(now_naive);
                active
                    .update(&tx)
                    .await
                    .map_err(|e| format!("فشل تحديث رصيد المخزن: {}", e))?
                    .quantity
            }
            None => {
                warehouse_stock::ActiveModel {
                    warehouse_id: Set(input.warehouse_id),
                    product_id: Set(item.product_id),
                    quantity: Set(qty),
                    updated_at: Set(now_naive),
                    ..Default::default()
                }
                .insert(&tx)
                .await
                .map_err(|e| format!("فشل إنشاء رصيد المخزن: {}", e))?
                .quantity
            }
        };

        if let Some(prod_model) = products::Entity::find_by_id(item.product_id)
            .one(&tx)
            .await
            .map_err(|e| format!("فشل جلب الصنف لتحديث التكلفة: {}", e))?
        {
            let mut active_prod: products::ActiveModel = prod_model.into();
            active_prod.cost_price = Set(cost);
            active_prod.updated_at = Set(now_naive);
            active_prod
                .update(&tx)
                .await
                .map_err(|e| format!("فشل تحديث سعر تكلفة الصنف: {}", e))?;
        }

        stock_movements::ActiveModel {
            warehouse_id: Set(input.warehouse_id),
            product_id: Set(item.product_id),
            movement_type: Set(StockMovementType::Purchase),
            quantity_change: Set(qty),
            quantity_after: Set(qty_after),
            reference_type: Set(Some("purchase_invoice".to_string())),
            reference_id: Set(Some(invoice_id)),
            notes: Set(Some(format!("توريد فاتورة مشتريات {}", inv_num))),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if let Some(sup_id) = input.supplier_id {
        if remaining_dec > Decimal::ZERO {
            if let Some(sup_model) = suppliers::Entity::find_by_id(sup_id)
                .one(&tx)
                .await
                .map_err(|e| format!("فشل جلب المورد: {}", e))?
            {
                let next_bal = (sup_model.current_balance + remaining_dec).round_dp(2);
                let mut active_sup: suppliers::ActiveModel = sup_model.into();
                active_sup.current_balance = Set(next_bal);
                active_sup
                    .update(&tx)
                    .await
                    .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
            }
        }
    }

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت فاتورة المشتريات: {}", e))?;

    Ok(invoice_id)
}

pub async fn inventory_conduct_periodic_count_db(
    input: ConductPeriodicInventoryInput,
) -> Result<i32, String> {
    if input.items.is_empty() {
        return Err("لا توجد أصناف لتنفيذ الجرد الدوري.".to_string());
    }

    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة الجرد الدوري: {}", e))?;

    let now_naive = Local::now().naive_local();
    let inserted_inv = periodic_inventories::ActiveModel {
        warehouse_id: Set(input.warehouse_id),
        status: Set(PeriodicInventoryStatus::Completed),
        total_variance_value: Set(Decimal::ZERO),
        notes: Set(input.notes),
        completed_at: Set(Some(now_naive)),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل إنشاء محضر الجرد الدوري: {}", e))?;

    let inventory_id = inserted_inv.id;
    let mut total_variance_val = Decimal::ZERO;

    for item in &input.items {
        let actual_qty = Decimal::from_str(&format!("{:.3}", item.actual_quantity.max(0.0)))
            .unwrap_or(Decimal::ZERO);

        let existing_stock = warehouse_stock::Entity::find()
            .filter(warehouse_stock::Column::WarehouseId.eq(input.warehouse_id))
            .filter(warehouse_stock::Column::ProductId.eq(item.product_id))
            .one(&tx)
            .await
            .map_err(|e| format!("فشل قراءة الرصيد النظامي: {}", e))?;
        let sys_qty = existing_stock
            .as_ref()
            .map(|s| s.quantity)
            .unwrap_or(Decimal::ZERO);

        let unit_cost = products::Entity::find_by_id(item.product_id)
            .one(&tx)
            .await
            .map_err(|e| format!("فشل قراءة تكلفة الصنف: {}", e))?
            .map(|p| p.cost_price)
            .unwrap_or(Decimal::ZERO);

        let variance_qty = (actual_qty - sys_qty).round_dp(3);
        let variance_val = (variance_qty * unit_cost).round_dp(2);
        total_variance_val += variance_val;

        periodic_inventory_items::ActiveModel {
            inventory_id: Set(inventory_id),
            product_id: Set(item.product_id),
            system_quantity: Set(sys_qty),
            actual_quantity: Set(actual_qty),
            variance_quantity: Set(variance_qty),
            variance_value: Set(variance_val),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل حفظ بند الجرد الدوري: {}", e))?;

        match existing_stock {
            Some(st) => {
                let mut active: warehouse_stock::ActiveModel = st.into();
                active.quantity = Set(actual_qty);
                active.updated_at = Set(now_naive);
                active
                    .update(&tx)
                    .await
                    .map_err(|e| format!("فشل تسوية رصيد المخزن: {}", e))?;
            }
            None => {
                warehouse_stock::ActiveModel {
                    warehouse_id: Set(input.warehouse_id),
                    product_id: Set(item.product_id),
                    quantity: Set(actual_qty),
                    updated_at: Set(now_naive),
                    ..Default::default()
                }
                .insert(&tx)
                .await
                .map_err(|e| format!("فشل تسوية رصيد المخزن: {}", e))?;
            }
        }

        if variance_qty != Decimal::ZERO {
            stock_movements::ActiveModel {
                warehouse_id: Set(input.warehouse_id),
                product_id: Set(item.product_id),
                movement_type: Set(StockMovementType::Adjustment),
                quantity_change: Set(variance_qty),
                quantity_after: Set(actual_qty),
                reference_type: Set(Some("periodic_inventory".to_string())),
                reference_id: Set(Some(inventory_id)),
                notes: Set(Some("تسوية فرق جرد دوري".to_string())),
                ..Default::default()
            }
            .insert(&tx)
            .await
            .map_err(|e| format!("فشل تسجيل حركة تسوية الجرد: {}", e))?;
        }
    }

    let mut active_inv: periodic_inventories::ActiveModel = inserted_inv.into();
    active_inv.total_variance_value = Set(total_variance_val.round_dp(2));
    active_inv
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث إجمالي فروقات الجرد: {}", e))?;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت الجرد الدوري: {}", e))?;

    Ok(inventory_id)
}

pub async fn inventory_update_product_db(
    input: UpdateProductInput,
) -> Result<InventoryProductDto, String> {
    let sku = input.sku.trim().to_string();
    let name = input.name.trim().to_string();
    if sku.is_empty() || name.is_empty() {
        return Err("رمز الصنف (SKU) واسم الصنف حقول مطلوبة.".to_string());
    }

    let ptype = ProductType::from_str_or_oil(&input.product_type);
    let cost_dec = parse_decimal_or_zero(&input.cost_price).round_dp(2);
    let sell_dec = parse_decimal_or_zero(&input.selling_price).round_dp(2);
    let min_alert_dec = input
        .min_stock_alert
        .as_deref()
        .map(parse_decimal_or_zero)
        .unwrap_or_else(|| Decimal::from(5))
        .round_dp(2);

    let unit = input
        .unit
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("piece")
        .to_string();

    let oem_opt = input
        .oem_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let visc_opt = input
        .viscosity_grade
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let barcode_opt = input
        .barcode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let units_per_box_dec = input
        .units_per_box
        .as_deref()
        .map(parse_decimal_or_zero)
        .filter(|d| *d > Decimal::ZERO)
        .unwrap_or_else(|| Decimal::from(1))
        .round_dp(3);
    let box_price_opt = input
        .box_selling_price
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| parse_decimal_or_zero(s).round_dp(2));

    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة تعديل الصنف: {}", e))?;

    let existing = products::Entity::find_by_id(input.id)
        .one(&tx)
        .await
        .map_err(|e| format!("فشل جلب الصنف: {}", e))?
        .ok_or_else(|| format!("الصنف رقم {} غير موجود.", input.id))?;

    let now_naive = Local::now().naive_local();
    let mut active: products::ActiveModel = existing.into();
    active.sku = Set(sku);
    active.barcode = Set(barcode_opt);
    active.name = Set(name);
    active.product_type = Set(ptype);
    active.oem_number = Set(oem_opt);
    active.viscosity_grade = Set(visc_opt);
    active.unit = Set(unit);
    active.cost_price = Set(cost_dec);
    active.selling_price = Set(sell_dec);
    active.units_per_box = Set(units_per_box_dec);
    active.box_selling_price = Set(box_price_opt);
    active.min_stock_alert = Set(min_alert_dec);
    active.category_id = Set(input.category_id);
    active.updated_at = Set(now_naive);

    let updated = active
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تعديل الصنف: {}", e))?;

    if let Some(qty_str) = input
        .stock_quantity
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let qty_dec = parse_decimal_or_zero(qty_str).max(Decimal::ZERO).round_dp(3);
        if let Ok(Some(main_wh)) = warehouses::Entity::find()
            .filter(warehouses::Column::IsActive.eq(true))
            .order_by_desc(warehouses::Column::IsMain)
            .order_by_asc(warehouses::Column::Id)
            .one(&tx)
            .await
        {
            match warehouse_stock::Entity::find()
                .filter(warehouse_stock::Column::WarehouseId.eq(main_wh.id))
                .filter(warehouse_stock::Column::ProductId.eq(input.id))
                .one(&tx)
                .await
            {
                Ok(Some(st)) => {
                    let mut st_active: warehouse_stock::ActiveModel = st.into();
                    st_active.quantity = Set(qty_dec);
                    st_active.updated_at = Set(now_naive);
                    let _ = st_active.update(&tx).await;
                }
                _ => {
                    let _ = warehouse_stock::ActiveModel {
                        warehouse_id: Set(main_wh.id),
                        product_id: Set(input.id),
                        quantity: Set(qty_dec),
                        updated_at: Set(now_naive),
                        ..Default::default()
                    }
                    .insert(&tx)
                    .await;
                }
            }
        }
    }

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت تعديل الصنف: {}", e))?;

    Ok(product_model_to_dto(updated, &HashMap::new()))
}

pub async fn inventory_delete_product_db(product_id: i32) -> Result<bool, String> {
    let db = connect_sea_orm().await?;
    let existing = products::Entity::find_by_id(product_id)
        .one(&db)
        .await
        .map_err(|e| format!("فشل جلب الصنف: {}", e))?;
    match existing {
        Some(prod) => {
            let mut active: products::ActiveModel = prod.into();
            active.is_active = Set(false);
            active.updated_at = Set(Local::now().naive_local());
            active
                .update(&db)
                .await
                .map_err(|e| format!("فشل حذف الصنف: {}", e))?;
            Ok(true)
        }
        None => Ok(false),
    }
}

pub async fn inventory_list_categories_db() -> Result<Vec<InventoryCategoryDto>, String> {
    let db = connect_sea_orm().await?;
    let cat_models = categories::Entity::find()
        .order_by_desc(categories::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب قائمة التصنيفات: {}", e))?;

    let active_products = products::Entity::find()
        .filter(products::Column::IsActive.eq(true))
        .all(&db)
        .await
        .unwrap_or_default();

    let mut counts: HashMap<i32, i64> = HashMap::new();
    for p in active_products {
        if let Some(cid) = p.category_id {
            *counts.entry(cid).or_insert(0) += 1;
        }
    }

    Ok(cat_models
        .into_iter()
        .map(|c| {
            let cnt = *counts.get(&c.id).unwrap_or(&0);
            InventoryCategoryDto {
                id: c.id,
                name: c.name,
                description: c.description,
                is_active: c.is_active,
                products_count: cnt,
                items_count: cnt,
            }
        })
        .collect())
}

pub async fn inventory_create_category_db(
    input: CreateCategoryInput,
) -> Result<InventoryCategoryDto, String> {
    let name = input.name.trim().to_string();
    if name.is_empty() {
        return Err("اسم التصنيف مطلوب.".to_string());
    }
    let desc_opt = input
        .description
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let db = connect_sea_orm().await?;
    let inserted = categories::ActiveModel {
        name: Set(name),
        description: Set(desc_opt),
        is_active: Set(true),
        ..Default::default()
    }
    .insert(&db)
    .await
    .map_err(|e| format!("فشل إضافة التصنيف (قد يكون الاسم مكرراً): {}", e))?;

    Ok(InventoryCategoryDto {
        id: inserted.id,
        name: inserted.name,
        description: inserted.description,
        is_active: inserted.is_active,
        products_count: 0,
        items_count: 0,
    })
}

pub async fn inventory_delete_category_db(category_id: i32) -> Result<bool, String> {
    let db = connect_sea_orm().await?;
    let res = categories::Entity::delete_by_id(category_id)
        .exec(&db)
        .await
        .map_err(|e| format!("فشل حذف التصنيف: {}", e))?;
    Ok(res.rows_affected > 0)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SupplierCreditSummaryDto {
    pub supplier_id: Option<i32>,
    pub supplier_name: String,
    pub invoices_count: i64,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub payment_status: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditPurchaseInvoiceDto {
    pub id: i32,
    pub invoice_number: String,
    pub supplier_id: Option<i32>,
    pub supplier_name: String,
    pub warehouse_name: String,
    pub total_amount: String,
    pub paid_amount: String,
    pub remaining_amount: String,
    pub status: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditPurchaseStatementsDto {
    pub total_credit_amount: String,
    pub total_paid_amount: String,
    pub total_remaining_amount: String,
    pub invoices_count: usize,
    pub suppliers_summary: Vec<SupplierCreditSummaryDto>,
    pub invoices: Vec<CreditPurchaseInvoiceDto>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditPurchaseFilterInput {
    pub supplier_id: Option<i32>,
    pub payment_status: Option<String>, // "all" | "unpaid" | "partial" | "paid"
    pub date_from: Option<String>,
    pub date_to: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PayPurchaseInvoiceInput {
    pub purchase_invoice_id: i32,
    pub amount: f64,
    pub payment_method: String, // "cash" | "bank_transfer"
    pub notes: Option<String>,
}

pub async fn inventory_get_credit_purchase_statements_db(
    filter: Option<CreditPurchaseFilterInput>,
) -> Result<CreditPurchaseStatementsDto, String> {
    let db = connect_sea_orm().await?;
    let f = filter.unwrap_or(CreditPurchaseFilterInput {
        supplier_id: None,
        payment_status: None,
        date_from: None,
        date_to: None,
    });

    let status_filter = f
        .payment_status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(str::to_string);
    let date_from = f
        .date_from
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let date_to = f
        .date_to
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let mut query = purchase_invoices::Entity::find().order_by_desc(purchase_invoices::Column::Id);
    if let Some(sid) = f.supplier_id {
        query = query.filter(purchase_invoices::Column::SupplierId.eq(sid));
    }
    let all_invoices = query
        .all(&db)
        .await
        .map_err(|e| format!("تعذر جلب كشوفات فواتير الشراء الآجلة: {}", e))?;

    let sup_map: HashMap<i32, String> = suppliers::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|s| (s.id, s.name))
        .collect();
    let wh_map: HashMap<i32, String> = warehouses::Entity::find()
        .all(&db)
        .await
        .unwrap_or_default()
        .into_iter()
        .map(|w| (w.id, w.name))
        .collect();

    let mut total_credit = Decimal::ZERO;
    let mut total_paid = Decimal::ZERO;
    let mut total_remaining = Decimal::ZERO;
    let mut invoices = Vec::new();
    let mut supplier_map: BTreeMap<(Option<i32>, String), (i64, Decimal, Decimal, Decimal)> =
        BTreeMap::new();

    for pi in all_invoices {
        let is_credit_relevant = matches!(pi.status, InvoiceStatus::Credit | InvoiceStatus::Partial)
            || pi.remaining_amount > Decimal::ZERO
            || (pi.supplier_id.is_some() && pi.status == InvoiceStatus::Completed);
        if !is_credit_relevant {
            continue;
        }

        let inv_date = pi.created_at.format("%Y-%m-%d").to_string();
        if let Some(ref df) = date_from {
            if inv_date < *df {
                continue;
            }
        }
        if let Some(ref dt) = date_to {
            if inv_date > *dt {
                continue;
            }
        }

        let computed_status = if pi.remaining_amount <= Decimal::ZERO {
            "paid"
        } else if pi.paid_amount > Decimal::ZERO {
            "partial"
        } else {
            "unpaid"
        };

        if let Some(ref sf) = status_filter {
            if sf != computed_status {
                continue;
            }
        }

        let supplier_name = pi
            .supplier_id
            .and_then(|sid| sup_map.get(&sid).cloned())
            .unwrap_or_else(|| "مورد عام".to_string());
        let warehouse_name = wh_map
            .get(&pi.warehouse_id)
            .cloned()
            .unwrap_or_else(|| "المخزن الرئيسي".to_string());

        let tot = pi.total_amount;
        let paid = pi.paid_amount;
        let rem = pi.remaining_amount;

        total_credit += tot;
        total_paid += paid;
        total_remaining += rem;

        let entry = supplier_map
            .entry((pi.supplier_id, supplier_name.clone()))
            .or_insert((0, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO));
        entry.0 += 1;
        entry.1 += tot;
        entry.2 += paid;
        entry.3 += rem;

        invoices.push(CreditPurchaseInvoiceDto {
            id: pi.id,
            invoice_number: pi.invoice_number,
            supplier_id: pi.supplier_id,
            supplier_name,
            warehouse_name,
            total_amount: fmt_dec2(tot),
            paid_amount: fmt_dec2(paid),
            remaining_amount: fmt_dec2(rem),
            status: computed_status.to_string(),
            created_at: pi.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
        });
    }

    let suppliers_summary = supplier_map
        .into_iter()
        .map(|((supplier_id, supplier_name), (count, tot, paid, rem))| {
            let p_status = if rem <= Decimal::ZERO {
                "paid"
            } else if paid > Decimal::ZERO {
                "partial"
            } else {
                "unpaid"
            };
            SupplierCreditSummaryDto {
                supplier_id,
                supplier_name,
                invoices_count: count,
                total_amount: fmt_dec2(tot),
                paid_amount: fmt_dec2(paid),
                remaining_amount: fmt_dec2(rem),
                payment_status: p_status.to_string(),
            }
        })
        .collect();

    Ok(CreditPurchaseStatementsDto {
        total_credit_amount: fmt_dec2(total_credit),
        total_paid_amount: fmt_dec2(total_paid),
        total_remaining_amount: fmt_dec2(total_remaining),
        invoices_count: invoices.len(),
        suppliers_summary,
        invoices,
    })
}

pub async fn inventory_pay_purchase_invoice_db(
    input: PayPurchaseInvoiceInput,
) -> Result<CreditPurchaseInvoiceDto, String> {
    if input.amount <= 0.0 || !input.amount.is_finite() {
        return Err("يجب إدخال مبلغ سداد أكبر من صفر.".to_string());
    }
    let pay_dec = Decimal::from_f64_retain(input.amount)
        .ok_or_else(|| "مبلغ السداد غير صالح.".to_string())?
        .round_dp(2);

    let method = if input.payment_method.trim() == "bank_transfer" {
        "bank_transfer"
    } else {
        "cash"
    };

    let db = connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة سداد المورد: {}", e))?;

    let inv_model = purchase_invoices::Entity::find_by_id(input.purchase_invoice_id)
        .one(&tx)
        .await
        .map_err(|e| format!("فشل جلب فاتورة الشراء: {}", e))?
        .ok_or_else(|| "لم يتم العثور على فاتورة الشراء المطلوبة.".to_string())?;

    let invoice_number = inv_model.invoice_number.clone();
    let supplier_id = inv_model.supplier_id;
    let warehouse_id = inv_model.warehouse_id;
    let tot_dec = inv_model.total_amount;
    let paid_dec = inv_model.paid_amount;
    let rem_dec = inv_model.remaining_amount;
    let created_at = inv_model.created_at.format("%Y-%m-%d %H:%M:%S").to_string();

    if pay_dec > rem_dec {
        return Err(format!(
            "مبلغ السداد ({}) يتجاوز المتبقي المستحق ({}).",
            pay_dec, rem_dec
        ));
    }

    let new_paid = (paid_dec + pay_dec).round_dp(2);
    let new_rem = (rem_dec - pay_dec).max(Decimal::ZERO).round_dp(2);
    let new_db_status = if new_rem <= Decimal::ZERO {
        InvoiceStatus::Completed
    } else {
        InvoiceStatus::Partial
    };

    let mut active_inv: purchase_invoices::ActiveModel = inv_model.into();
    active_inv.paid_amount = Set(new_paid);
    active_inv.remaining_amount = Set(new_rem);
    active_inv.status = Set(new_db_status);
    active_inv
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث فاتورة الشراء: {}", e))?;

    let supplier_name = if let Some(sid) = supplier_id {
        if let Some(sup_model) = suppliers::Entity::find_by_id(sid)
            .one(&tx)
            .await
            .map_err(|e| format!("فشل جلب المورد: {}", e))?
        {
            let sname = sup_model.name.clone();
            let next_bal = (sup_model.current_balance - pay_dec)
                .max(Decimal::ZERO)
                .round_dp(2);
            let mut active_sup: suppliers::ActiveModel = sup_model.into();
            active_sup.current_balance = Set(next_bal);
            active_sup
                .update(&tx)
                .await
                .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
            sname
        } else {
            "مورد عام".to_string()
        }
    } else {
        "مورد عام".to_string()
    };

    let warehouse_name = warehouses::Entity::find_by_id(warehouse_id)
        .one(&tx)
        .await
        .ok()
        .flatten()
        .map(|w| w.name)
        .unwrap_or_else(|| "المخزن الرئيسي".to_string());

    let acc_code = if method == "bank_transfer" {
        "MAIN_BANK"
    } else {
        "MAIN_CASH"
    };
    if let Some(ta_model) = treasury_accounts::Entity::find()
        .filter(treasury_accounts::Column::Code.eq(acc_code))
        .one(&tx)
        .await
        .map_err(|e| format!("فشل جلب الخزينة: {}", e))?
    {
        let ta_id = ta_model.id;
        let next_bal = (ta_model.balance - pay_dec).round_dp(2);
        let mut active_ta: treasury_accounts::ActiveModel = ta_model.into();
        active_ta.balance = Set(next_bal);
        active_ta.updated_at = Set(Local::now().naive_local());
        active_ta
            .update(&tx)
            .await
            .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

        let desc = input
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|n| format!("سداد فاتورة شراء {} ({})", invoice_number, n))
            .unwrap_or_else(|| format!("سداد فاتورة شراء آجلة {}", invoice_number));

        treasury_transactions::ActiveModel {
            treasury_account_id: Set(ta_id),
            tx_type: Set(TreasuryTxType::Outflow),
            category: Set("supplier_payment".to_string()),
            amount: Set(pay_dec),
            balance_after: Set(next_bal),
            reference_type: Set(Some("purchase_invoice".to_string())),
            reference_id: Set(Some(input.purchase_invoice_id)),
            description: Set(Some(desc)),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل تسجيل حركة الخزينة: {}", e))?;
    }

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت سداد فاتورة الشراء: {}", e))?;

    Ok(CreditPurchaseInvoiceDto {
        id: input.purchase_invoice_id,
        invoice_number,
        supplier_id,
        supplier_name,
        warehouse_name,
        total_amount: fmt_dec2(tot_dec),
        paid_amount: fmt_dec2(new_paid),
        remaining_amount: fmt_dec2(new_rem),
        status: if new_rem <= Decimal::ZERO {
            "paid".to_string()
        } else {
            "partial".to_string()
        },
        created_at,
    })
}
