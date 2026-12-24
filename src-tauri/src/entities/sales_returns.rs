use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "sales_returns")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub return_number: String,
    pub original_invoice_id: Option<i32>,
    pub customer_id: Option<i32>,
    pub warehouse_id: i32,
    pub daily_closing_id: i32,
    pub refund_method: String,
    pub total_amount: Decimal,
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
