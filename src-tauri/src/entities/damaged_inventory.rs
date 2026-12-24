use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "damaged_inventory")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub record_number: String,
    pub warehouse_id: i32,
    pub product_id: i32,
    pub quantity: Decimal,
    pub unit_cost: Decimal,
    pub total_loss: Decimal,
    pub reason: String,
    pub damaged_at: DateTimeWithTimeZone,
    pub created_by_user_id: Option<i32>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
