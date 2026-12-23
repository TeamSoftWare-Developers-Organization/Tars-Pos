use crate::db::connect_db;
use rust_decimal::Decimal;
use serde::{Deserialize, Serialize};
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

pub async fn inventory_fetch_workspace_data_db() -> Result<InventoryWorkspaceDataDto, String> {
    let client = connect_db().await?;

    // التأكد من وجود المخزن الرئيسي على الأقل عند أول استخدام
    let _ = client
        .execute(
            "INSERT INTO warehouses (code, name, is_main, is_active) \
             SELECT 'WH_MAIN', 'المخزن الرئيسي', true, true \
             WHERE NOT EXISTS (SELECT 1 FROM warehouses WHERE is_active = true)",
            &[],
        )
        .await;

    let prod_rows = client
        .query(
            "SELECT p.id, p.sku, p.barcode, p.oem_number, p.name, p.product_type::text, p.viscosity_grade, p.unit, \
                    p.cost_price::text, p.selling_price::text, p.units_per_box::text, p.box_selling_price::text, p.min_stock_alert::text, \
                    p.category_id, c.name \
             FROM products p \
             LEFT JOIN categories c ON c.id = p.category_id \
             WHERE p.is_active = true \
             ORDER BY p.id DESC",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب قائمة الأصناف: {}", e))?;

    let products = prod_rows
        .into_iter()
        .map(|r| InventoryProductDto {
            id: r.get(0),
            sku: r.get(1),
            barcode: r.get(2),
            oem_number: r.get(3),
            name: r.get(4),
            product_type: r.get(5),
            viscosity_grade: r.get(6),
            unit: r.get(7),
            cost_price: r.get(8),
            selling_price: r.get(9),
            units_per_box: r.get(10),
            box_selling_price: r.get(11),
            min_stock_alert: r.get(12),
            category_id: r.get(13),
            category_name: r.get(14),
        })
        .collect();

    let sup_rows = client
        .query(
            "SELECT id, name, phone, company_name, current_balance::text \
             FROM suppliers \
             WHERE is_active = true \
             ORDER BY id DESC",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب قائمة الموردين: {}", e))?;

    let suppliers = sup_rows
        .into_iter()
        .map(|r| InventorySupplierDto {
            id: r.get(0),
            name: r.get(1),
            phone: r.get(2),
            company_name: r.get(3),
            current_balance: r.get(4),
        })
        .collect();

    let wh_rows = client
        .query(
            "SELECT id, code, name, is_main \
             FROM warehouses \
             WHERE is_active = true \
             ORDER BY is_main DESC, id ASC",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب قائمة المخازن: {}", e))?;

    let warehouses = wh_rows
        .into_iter()
        .map(|r| InventoryWarehouseDto {
            id: r.get(0),
            code: r.get(1),
            name: r.get(2),
            is_main: r.get(3),
        })
        .collect();

    let stock_rows = client
        .query(
            "SELECT warehouse_id, product_id, quantity::text FROM warehouse_stock",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب أرصدة المخزون: {}", e))?;

    let stocks = stock_rows
        .into_iter()
        .map(|r| InventoryStockDto {
            warehouse_id: r.get(0),
            product_id: r.get(1),
            quantity: r.get(2),
        })
        .collect();

    let purchase_rows = client
        .query(
            "SELECT pi.id,
                    pi.invoice_number,
                    COALESCE(s.name, 'مورد عام') AS supplier_name,
                    COALESCE(w.name, 'المخزن الرئيسي') AS warehouse_name,
                    COALESCE(
                        (SELECT STRING_AGG(p.name || ' × ' || pii.quantity::text, '، ')
                         FROM purchase_invoice_items pii
                         JOIN products p ON p.id = pii.product_id
                         WHERE pii.purchase_invoice_id = pi.id),
                        '—'
                    ) AS items_summary,
                    pi.total_amount::text,
                    pi.paid_amount::text,
                    pi.remaining_amount::text,
                    pi.status::text,
                    pi.created_at::text
             FROM purchase_invoices pi
             LEFT JOIN suppliers s ON s.id = pi.supplier_id
             LEFT JOIN warehouses w ON w.id = pi.warehouse_id
             ORDER BY pi.id DESC
             LIMIT 100",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب فواتير المشتريات: {}", e))?;

    let purchase_item_rows = client
        .query(
            "SELECT pii.purchase_invoice_id,
                    COALESCE(p.name, 'صنف') AS product_name,
                    COALESCE(p.sku, '') AS sku,
                    pii.quantity::text,
                    pii.unit_cost::text,
                    pii.line_total::text
             FROM purchase_invoice_items pii
             LEFT JOIN products p ON p.id = pii.product_id
             WHERE pii.purchase_invoice_id IN (
                 SELECT id FROM purchase_invoices ORDER BY id DESC LIMIT 100
             )
             ORDER BY pii.id ASC",
            &[],
        )
        .await
        .unwrap_or_default();

    let mut purchase_items_map: std::collections::HashMap<i32, Vec<InventoryPurchaseInvoiceItemDto>> =
        std::collections::HashMap::new();
    for ir in purchase_item_rows {
        let inv_id: i32 = ir.get(0);
        purchase_items_map
            .entry(inv_id)
            .or_default()
            .push(InventoryPurchaseInvoiceItemDto {
                product_name: ir.get(1),
                sku: ir.get(2),
                quantity: ir.get(3),
                unit_cost: ir.get(4),
                line_total: ir.get(5),
            });
    }

    let purchase_invoices = purchase_rows
        .into_iter()
        .map(|r| {
            let inv_id: i32 = r.get(0);
            InventoryPurchaseInvoiceDto {
                id: inv_id,
                invoice_number: r.get(1),
                supplier_name: r.get(2),
                warehouse_name: r.get(3),
                items_summary: r.get(4),
                items: purchase_items_map.remove(&inv_id).unwrap_or_default(),
                total_amount: r.get(5),
                paid_amount: r.get(6),
                remaining_amount: r.get(7),
                status: r.get(8),
                created_at: r.get(9),
            }
        })
        .collect();

    let categories = inventory_list_categories_db().await?;

    Ok(InventoryWorkspaceDataDto {
        products,
        suppliers,
        warehouses,
        stocks,
        purchase_invoices,
        categories,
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

    let ptype = match input.product_type.as_str() {
        "oil" | "spare_part" | "accessory" | "service" => input.product_type.as_str(),
        _ => "oil",
    };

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
        .unwrap_or("piece");

    let oem_opt = input
        .oem_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let visc_opt = input
        .viscosity_grade
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let barcode_opt = input
        .barcode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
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

    let mut client = connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة إضافة الصنف: {}", e))?;

    let row = tx
        .query_one(
            "INSERT INTO products \
                (sku, barcode, name, product_type, oem_number, viscosity_grade, unit, cost_price, selling_price, units_per_box, box_selling_price, min_stock_alert, category_id, is_active) \
             VALUES ($1, $2, $3, $4::text::product_type, $5, $6, $7, $8, $9, $10, $11, $12, $13, true) \
             RETURNING id, sku, barcode, oem_number, name, product_type::text, viscosity_grade, unit, \
                       cost_price::text, selling_price::text, units_per_box::text, box_selling_price::text, min_stock_alert::text, category_id",
            &[
                &sku,
                &barcode_opt,
                &name,
                &ptype,
                &oem_opt,
                &visc_opt,
                &unit,
                &cost_dec,
                &sell_dec,
                &units_per_box_dec,
                &box_price_opt,
                &min_alert_dec,
                &input.category_id,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ الصنف في قاعدة البيانات: {}", e))?;

    let product_id: i32 = row.get(0);

    // تهيئة رصيد الصنف (0.000) في المخزن الرئيسي إن وجد
    let _ = tx
        .execute(
            "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) \
             SELECT id, $1, 0.000 FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1 \
             ON CONFLICT (warehouse_id, product_id) DO NOTHING",
            &[&product_id],
        )
        .await;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت معاملة إضافة الصنف: {}", e))?;

    Ok(InventoryProductDto {
        id: product_id,
        sku: row.get(1),
        barcode: row.get(2),
        oem_number: row.get(3),
        name: row.get(4),
        product_type: row.get(5),
        viscosity_grade: row.get(6),
        unit: row.get(7),
        cost_price: row.get(8),
        selling_price: row.get(9),
        units_per_box: row.get(10),
        box_selling_price: row.get(11),
        min_stock_alert: row.get(12),
        category_id: row.get(13),
        category_name: None,
    })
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
        .filter(|s| !s.is_empty());
    let company = input
        .company_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let client = connect_db().await?;
    let row = client
        .query_one(
            "INSERT INTO suppliers (name, phone, company_name, is_active) \
             VALUES ($1, $2, $3, true) \
             RETURNING id, name, phone, company_name, current_balance::text",
            &[&name, &phone, &company],
        )
        .await
        .map_err(|e| format!("فشل حفظ المورد: {}", e))?;

    Ok(InventorySupplierDto {
        id: row.get(0),
        name: row.get(1),
        phone: row.get(2),
        company_name: row.get(3),
        current_balance: row.get(4),
    })
}

pub async fn inventory_create_purchase_invoice_db(
    input: CreatePurchaseInvoiceInput,
) -> Result<i32, String> {
    if input.items.is_empty() {
        return Err("لا يمكن حفظ فاتورة مشتريات بدون أصناف.".to_string());
    }

    let mut client = connect_db().await?;
    let tx = client
        .transaction()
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
        "completed"
    } else if paid_dec > Decimal::ZERO {
        "partial"
    } else {
        "credit"
    };

    let inv_row = tx
        .query_one(
            "INSERT INTO purchase_invoices \
                (invoice_number, supplier_id, warehouse_id, status, total_amount, paid_amount, remaining_amount) \
             VALUES ($1, $2, $3, $4::text::invoice_status, $5, $6, $7) \
             RETURNING id",
            &[
                &input.invoice_number.trim(),
                &input.supplier_id,
                &input.warehouse_id,
                &status,
                &total_dec,
                &paid_dec,
                &remaining_dec,
            ],
        )
        .await
        .map_err(|e| format!("فشل إنشاء فاتورة المشتريات: {}", e))?;

    let invoice_id: i32 = inv_row.get(0);

    for item in &input.items {
        let qty = Decimal::from_str(&format!("{:.3}", item.quantity)).unwrap_or(Decimal::ZERO);
        let cost = Decimal::from_str(&format!("{:.2}", item.unit_cost)).unwrap_or(Decimal::ZERO);
        let line_total = (qty * cost).round_dp(2);

        tx.execute(
            "INSERT INTO purchase_invoice_items \
                (purchase_invoice_id, product_id, quantity, unit_cost, line_total) \
             VALUES ($1, $2, $3, $4, $5)",
            &[&invoice_id, &item.product_id, &qty, &cost, &line_total],
        )
        .await
        .map_err(|e| format!("فشل إضافة بند المشتريات: {}", e))?;

        let stock_row = tx
            .query_one(
                "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) \
                 VALUES ($1, $2, $3) \
                 ON CONFLICT (warehouse_id, product_id) \
                 DO UPDATE SET quantity = warehouse_stock.quantity + $3, updated_at = NOW() \
                 RETURNING quantity",
                &[&input.warehouse_id, &item.product_id, &qty],
            )
            .await
            .map_err(|e| format!("فشل تحديث رصيد المخزن: {}", e))?;

        let qty_after: Decimal = stock_row.get(0);

        tx.execute(
            "UPDATE products SET cost_price = $1, updated_at = NOW() WHERE id = $2",
            &[&cost, &item.product_id],
        )
        .await
        .map_err(|e| format!("فشل تحديث سعر تكلفة الصنف: {}", e))?;

        tx.execute(
            "INSERT INTO stock_movements \
                (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes) \
             VALUES ($1, $2, 'purchase'::stock_movement_type, $3, $4, 'purchase_invoice', $5, $6)",
            &[
                &input.warehouse_id,
                &item.product_id,
                &qty,
                &qty_after,
                &invoice_id,
                &format!("توريد فاتورة مشتريات {}", input.invoice_number.trim()),
            ],
        )
        .await
        .map_err(|e| format!("فشل تسجيل حركة المخزون: {}", e))?;
    }

    if let Some(sup_id) = input.supplier_id {
        if remaining_dec > Decimal::ZERO {
            tx.execute(
                "UPDATE suppliers SET current_balance = current_balance + $1 WHERE id = $2",
                &[&remaining_dec, &sup_id],
            )
            .await
            .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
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

    let mut client = connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة الجرد الدوري: {}", e))?;

    let inv_row = tx
        .query_one(
            "INSERT INTO periodic_inventories \
                (warehouse_id, status, total_variance_value, notes, completed_at) \
             VALUES ($1, 'completed'::periodic_inventory_status, 0.00, $2, NOW()) \
             RETURNING id",
            &[&input.warehouse_id, &input.notes],
        )
        .await
        .map_err(|e| format!("فشل إنشاء محضر الجرد الدوري: {}", e))?;

    let inventory_id: i32 = inv_row.get(0);
    let mut total_variance_val = Decimal::ZERO;

    for item in &input.items {
        let actual_qty = Decimal::from_str(&format!("{:.3}", item.actual_quantity.max(0.0)))
            .unwrap_or(Decimal::ZERO);

        let sys_opt = tx
            .query_opt(
                "SELECT quantity FROM warehouse_stock WHERE warehouse_id = $1 AND product_id = $2",
                &[&input.warehouse_id, &item.product_id],
            )
            .await
            .map_err(|e| format!("فشل قراءة الرصيد النظامي: {}", e))?;
        let sys_qty: Decimal = sys_opt.map(|r| r.get(0)).unwrap_or(Decimal::ZERO);

        let cost_row = tx
            .query_opt(
                "SELECT cost_price FROM products WHERE id = $1",
                &[&item.product_id],
            )
            .await
            .map_err(|e| format!("فشل قراءة تكلفة الصنف: {}", e))?;
        let unit_cost: Decimal = cost_row.map(|r| r.get(0)).unwrap_or(Decimal::ZERO);

        let variance_qty = (actual_qty - sys_qty).round_dp(3);
        let variance_val = (variance_qty * unit_cost).round_dp(2);
        total_variance_val += variance_val;

        tx.execute(
            "INSERT INTO periodic_inventory_items \
                (inventory_id, product_id, system_quantity, actual_quantity, variance_quantity, variance_value) \
             VALUES ($1, $2, $3, $4, $5, $6)",
            &[
                &inventory_id,
                &item.product_id,
                &sys_qty,
                &actual_qty,
                &variance_qty,
                &variance_val,
            ],
        )
        .await
        .map_err(|e| format!("فشل حفظ بند الجرد الدوري: {}", e))?;

        tx.execute(
            "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity) \
             VALUES ($1, $2, $3) \
             ON CONFLICT (warehouse_id, product_id) \
             DO UPDATE SET quantity = $3, updated_at = NOW()",
            &[&input.warehouse_id, &item.product_id, &actual_qty],
        )
        .await
        .map_err(|e| format!("فشل تسوية رصيد المخزن: {}", e))?;

        if variance_qty != Decimal::ZERO {
            tx.execute(
                "INSERT INTO stock_movements \
                    (warehouse_id, product_id, movement_type, quantity_change, quantity_after, reference_type, reference_id, notes) \
                 VALUES ($1, $2, 'adjustment'::stock_movement_type, $3, $4, 'periodic_inventory', $5, $6)",
                &[
                    &input.warehouse_id,
                    &item.product_id,
                    &variance_qty,
                    &actual_qty,
                    &inventory_id,
                    &"تسوية فرق جرد دوري",
                ],
            )
            .await
            .map_err(|e| format!("فشل تسجيل حركة تسوية الجرد: {}", e))?;
        }
    }

    tx.execute(
        "UPDATE periodic_inventories SET total_variance_value = $1 WHERE id = $2",
        &[&total_variance_val, &inventory_id],
    )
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

    let ptype = match input.product_type.as_str() {
        "oil" | "spare_part" | "accessory" | "service" => input.product_type.as_str(),
        _ => "oil",
    };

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
        .unwrap_or("piece");

    let oem_opt = input
        .oem_number
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let visc_opt = input
        .viscosity_grade
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());

    let barcode_opt = input
        .barcode
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty());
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

    let mut client = connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة تعديل الصنف: {}", e))?;

    let row = tx
        .query_one(
            "UPDATE products \
             SET sku = $1, barcode = $2, name = $3, product_type = $4::text::product_type, oem_number = $5, \
                 viscosity_grade = $6, unit = $7, cost_price = $8, selling_price = $9, \
                 units_per_box = $10, box_selling_price = $11, min_stock_alert = $12, category_id = $13, updated_at = NOW() \
             WHERE id = $14 \
             RETURNING id, sku, barcode, oem_number, name, product_type::text, viscosity_grade, unit, \
                       cost_price::text, selling_price::text, units_per_box::text, box_selling_price::text, min_stock_alert::text, category_id",
            &[
                &sku,
                &barcode_opt,
                &name,
                &ptype,
                &oem_opt,
                &visc_opt,
                &unit,
                &cost_dec,
                &sell_dec,
                &units_per_box_dec,
                &box_price_opt,
                &min_alert_dec,
                &input.category_id,
                &input.id,
            ],
        )
        .await
        .map_err(|e| format!("فشل تعديل الصنف: {}", e))?;

    if let Some(qty_str) = input.stock_quantity.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        let qty_dec = parse_decimal_or_zero(qty_str).max(Decimal::ZERO).round_dp(3);
        let _ = tx
            .execute(
                "INSERT INTO warehouse_stock (warehouse_id, product_id, quantity, updated_at) \
                 SELECT id, $1, $2, NOW() FROM warehouses WHERE is_active = true ORDER BY is_main DESC, id ASC LIMIT 1 \
                 ON CONFLICT (warehouse_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = NOW()",
                &[&input.id, &qty_dec],
            )
            .await;
    }

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت تعديل الصنف: {}", e))?;

    Ok(InventoryProductDto {
        id: row.get(0),
        sku: row.get(1),
        barcode: row.get(2),
        oem_number: row.get(3),
        name: row.get(4),
        product_type: row.get(5),
        viscosity_grade: row.get(6),
        unit: row.get(7),
        cost_price: row.get(8),
        selling_price: row.get(9),
        units_per_box: row.get(10),
        box_selling_price: row.get(11),
        min_stock_alert: row.get(12),
        category_id: row.get(13),
        category_name: None,
    })
}

pub async fn inventory_delete_product_db(product_id: i32) -> Result<bool, String> {
    let client = connect_db().await?;
    let affected = client
        .execute(
            "UPDATE products SET is_active = false, updated_at = NOW() WHERE id = $1",
            &[&product_id],
        )
        .await
        .map_err(|e| format!("فشل حذف الصنف: {}", e))?;
    Ok(affected > 0)
}

pub async fn inventory_list_categories_db() -> Result<Vec<InventoryCategoryDto>, String> {
    let client = connect_db().await?;
    let cat_rows = client
        .query(
            "SELECT c.id, c.name, c.description, COALESCE(c.is_active, true) AS is_active, \
                    COUNT(p.id) FILTER (WHERE p.is_active = true) AS items_count \
             FROM categories c \
             LEFT JOIN products p ON p.category_id = c.id \
             GROUP BY c.id, c.name, c.description, c.is_active \
             ORDER BY c.id DESC",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر جلب قائمة التصنيفات: {}", e))?;

    Ok(cat_rows
        .into_iter()
        .map(|r| {
            let cnt: i64 = r.get(4);
            InventoryCategoryDto {
                id: r.get(0),
                name: r.get(1),
                description: r.get(2),
                is_active: r.get(3),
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
        .filter(|s| !s.is_empty());

    let client = connect_db().await?;
    let row = client
        .query_one(
            "INSERT INTO categories (name, description, is_active) VALUES ($1, $2, true)
             RETURNING id, name, description, is_active",
            &[&name, &desc_opt],
        )
        .await
        .map_err(|e| format!("فشل إضافة التصنيف (قد يكون الاسم مكرراً): {}", e))?;

    Ok(InventoryCategoryDto {
        id: row.get(0),
        name: row.get(1),
        description: row.get(2),
        is_active: row.get(3),
        products_count: 0,
        items_count: 0,
    })
}

pub async fn inventory_delete_category_db(category_id: i32) -> Result<bool, String> {
    let client = connect_db().await?;
    let affected = client
        .execute("DELETE FROM categories WHERE id = $1", &[&category_id])
        .await
        .map_err(|e| format!("فشل حذف التصنيف: {}", e))?;
    Ok(affected > 0)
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
    let client = connect_db().await?;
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

    let rows = client
        .query(
            "SELECT pi.id,
                    pi.invoice_number,
                    pi.supplier_id,
                    COALESCE(s.name, 'مورد عام') AS supplier_name,
                    COALESCE(w.name, 'المخزن الرئيسي') AS warehouse_name,
                    pi.total_amount::text,
                    pi.paid_amount::text,
                    pi.remaining_amount::text,
                    pi.status::text,
                    pi.created_at::text
             FROM purchase_invoices pi
             LEFT JOIN suppliers s ON s.id = pi.supplier_id
             LEFT JOIN warehouses w ON w.id = pi.warehouse_id
             WHERE (pi.status::text IN ('credit', 'partial') OR pi.remaining_amount > 0 OR (pi.supplier_id IS NOT NULL AND pi.status::text = 'paid'))
               AND ($1::int IS NULL OR pi.supplier_id = $1)
               AND ($2::text IS NULL OR (
                    ($2 = 'unpaid' AND pi.paid_amount = 0 AND pi.remaining_amount > 0) OR
                    ($2 = 'partial' AND pi.paid_amount > 0 AND pi.remaining_amount > 0) OR
                    ($2 = 'paid' AND pi.remaining_amount <= 0)
               ))
               AND ($3::text IS NULL OR pi.created_at::date >= $3::date)
               AND ($4::text IS NULL OR pi.created_at::date <= $4::date)
             ORDER BY pi.id DESC",
            &[&f.supplier_id, &status_filter, &date_from, &date_to],
        )
        .await
        .map_err(|e| format!("تعذر جلب كشوفات فواتير الشراء الآجلة: {}", e))?;

    let mut total_credit = Decimal::ZERO;
    let mut total_paid = Decimal::ZERO;
    let mut total_remaining = Decimal::ZERO;
    let mut invoices = Vec::with_capacity(rows.len());
    let mut supplier_map: std::collections::BTreeMap<(Option<i32>, String), (i64, Decimal, Decimal, Decimal)> =
        std::collections::BTreeMap::new();

    for r in rows {
        let supplier_id: Option<i32> = r.get(2);
        let supplier_name: String = r.get(3);
        let tot_str: String = r.get(5);
        let paid_str: String = r.get(6);
        let rem_str: String = r.get(7);

        let tot = parse_decimal_or_zero(&tot_str);
        let paid = parse_decimal_or_zero(&paid_str);
        let rem = parse_decimal_or_zero(&rem_str);

        total_credit += tot;
        total_paid += paid;
        total_remaining += rem;

        let entry = supplier_map
            .entry((supplier_id, supplier_name.clone()))
            .or_insert((0, Decimal::ZERO, Decimal::ZERO, Decimal::ZERO));
        entry.0 += 1;
        entry.1 += tot;
        entry.2 += paid;
        entry.3 += rem;

        let computed_status = if rem <= Decimal::ZERO {
            "paid".to_string()
        } else if paid > Decimal::ZERO {
            "partial".to_string()
        } else {
            "unpaid".to_string()
        };

        invoices.push(CreditPurchaseInvoiceDto {
            id: r.get(0),
            invoice_number: r.get(1),
            supplier_id,
            supplier_name,
            warehouse_name: r.get(4),
            total_amount: tot.round_dp(2).to_string(),
            paid_amount: paid.round_dp(2).to_string(),
            remaining_amount: rem.round_dp(2).to_string(),
            status: computed_status,
            created_at: r.get(9),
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
                total_amount: tot.round_dp(2).to_string(),
                paid_amount: paid.round_dp(2).to_string(),
                remaining_amount: rem.round_dp(2).to_string(),
                payment_status: p_status.to_string(),
            }
        })
        .collect();

    Ok(CreditPurchaseStatementsDto {
        total_credit_amount: total_credit.round_dp(2).to_string(),
        total_paid_amount: total_paid.round_dp(2).to_string(),
        total_remaining_amount: total_remaining.round_dp(2).to_string(),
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

    let mut client = connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة سداد المورد: {}", e))?;

    let inv_row = tx
        .query_opt(
            "SELECT pi.id, pi.invoice_number, pi.supplier_id, COALESCE(s.name, 'مورد عام'),
                    COALESCE(w.name, 'المخزن الرئيسي'), pi.total_amount::text,
                    pi.paid_amount::text, pi.remaining_amount::text, pi.created_at::text
             FROM purchase_invoices pi
             LEFT JOIN suppliers s ON s.id = pi.supplier_id
             LEFT JOIN warehouses w ON w.id = pi.warehouse_id
             WHERE pi.id = $1 FOR UPDATE OF pi",
            &[&input.purchase_invoice_id],
        )
        .await
        .map_err(|e| format!("فشل جلب فاتورة الشراء: {}", e))?
        .ok_or_else(|| "لم يتم العثور على فاتورة الشراء المطلوبة.".to_string())?;

    let invoice_number: String = inv_row.get(1);
    let supplier_id: Option<i32> = inv_row.get(2);
    let supplier_name: String = inv_row.get(3);
    let warehouse_name: String = inv_row.get(4);
    let tot_dec = parse_decimal_or_zero(&inv_row.get::<_, String>(5));
    let paid_dec = parse_decimal_or_zero(&inv_row.get::<_, String>(6));
    let rem_dec = parse_decimal_or_zero(&inv_row.get::<_, String>(7));
    let created_at: String = inv_row.get(8);

    if pay_dec > rem_dec {
        return Err(format!(
            "مبلغ السداد ({}) يتجاوز المتبقي المستحق ({}).",
            pay_dec, rem_dec
        ));
    }

    let new_paid = (paid_dec + pay_dec).round_dp(2);
    let new_rem = (rem_dec - pay_dec).max(Decimal::ZERO).round_dp(2);
    let new_db_status = if new_rem <= Decimal::ZERO {
        "paid"
    } else {
        "partial"
    };

    tx.execute(
        "UPDATE purchase_invoices
         SET paid_amount = $2, remaining_amount = $3, status = $4::text::invoice_status
         WHERE id = $1",
        &[&input.purchase_invoice_id, &new_paid, &new_rem, &new_db_status],
    )
    .await
    .map_err(|e| format!("فشل تحديث فاتورة الشراء: {}", e))?;

    if let Some(sid) = supplier_id {
        tx.execute(
            "UPDATE suppliers
             SET current_balance = GREATEST(0, current_balance - $2), updated_at = NOW()
             WHERE id = $1",
            &[&sid, &pay_dec],
        )
        .await
        .map_err(|e| format!("فشل تحديث رصيد المورد: {}", e))?;
    }

    let acc_code = if method == "bank_transfer" {
        "MAIN_BANK"
    } else {
        "MAIN_CASH"
    };
    if let Some(ta_row) = tx
        .query_opt(
            "SELECT id, balance::text FROM treasury_accounts WHERE code = $1 FOR UPDATE",
            &[&acc_code],
        )
        .await
        .map_err(|e| format!("فشل جلب الخزينة: {}", e))?
    {
        let ta_id: i32 = ta_row.get(0);
        let cur_bal = parse_decimal_or_zero(&ta_row.get::<_, String>(1));
        let next_bal = (cur_bal - pay_dec).round_dp(2);
        tx.execute(
            "UPDATE treasury_accounts SET balance = $2, updated_at = NOW() WHERE id = $1",
            &[&ta_id, &next_bal],
        )
        .await
        .map_err(|e| format!("فشل تحديث رصيد الخزينة: {}", e))?;

        let desc = input
            .notes
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|n| format!("سداد فاتورة شراء {} ({})", invoice_number, n))
            .unwrap_or_else(|| format!("سداد فاتورة شراء آجلة {}", invoice_number));

        tx.execute(
            "INSERT INTO treasury_transactions
             (treasury_account_id, tx_type, category, amount, balance_after, reference_type, reference_id, description)
             VALUES ($1, 'outflow'::treasury_tx_type, 'supplier_payment', $2, $3, 'purchase_invoice', $4, $5)",
            &[&ta_id, &pay_dec, &next_bal, &input.purchase_invoice_id, &desc],
        )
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
        total_amount: tot_dec.round_dp(2).to_string(),
        paid_amount: new_paid.to_string(),
        remaining_amount: new_rem.to_string(),
        status: if new_rem <= Decimal::ZERO {
            "paid".to_string()
        } else {
            "partial".to_string()
        },
        created_at,
    })
}
