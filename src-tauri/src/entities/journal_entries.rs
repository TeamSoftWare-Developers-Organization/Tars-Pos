use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "journal_entries")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub entry_number: String,
    pub entry_date: DateTimeWithTimeZone,
    pub reference_type: String,
    pub reference_id: Option<i32>,
    pub daily_closing_id: Option<i32>,
    pub description: String,
    pub total_debit: Decimal,
    pub total_credit: Decimal,
    pub created_by_user_id: Option<i32>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
