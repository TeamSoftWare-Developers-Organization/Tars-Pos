use sea_orm::entity::prelude::*;

use super::enums::ProductType;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "products")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub sku: String,
    pub barcode: Option<String>,
    pub oem_number: Option<String>,
    pub name: String,
    pub product_type: ProductType,
    pub category_id: Option<i32>,
    pub brand: Option<String>,
    pub viscosity_grade: Option<String>,
    pub volume_liters: Option<Decimal>,
    pub unit: String,
    pub cost_price: Decimal,
    pub selling_price: Decimal,
    pub wholesale_price: Option<Decimal>,
    pub units_per_box: Decimal,
    pub box_selling_price: Option<Decimal>,
    pub min_stock_alert: Decimal,
    pub is_active: bool,
    pub created_at: DateTime,
    pub updated_at: DateTime,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::categories::Entity",
        from = "Column::CategoryId",
        to = "super::categories::Column::Id",
        on_delete = "SetNull"
    )]
    Categories,
}

impl Related<super::categories::Entity> for Entity {
    fn to() -> RelationDef {
        Relation::Categories.def()
    }
}

impl ActiveModelBehavior for ActiveModel {}
