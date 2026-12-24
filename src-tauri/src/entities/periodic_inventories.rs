use sea_orm::entity::prelude::*;

use super::enums::PeriodicInventoryStatus;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "periodic_inventories")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub warehouse_id: i32,
    pub conducted_by_user_id: Option<i32>,
    pub status: PeriodicInventoryStatus,
    pub total_variance_value: Decimal,
    pub notes: Option<String>,
    pub started_at: DateTime,
    pub completed_at: Option<DateTime>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
