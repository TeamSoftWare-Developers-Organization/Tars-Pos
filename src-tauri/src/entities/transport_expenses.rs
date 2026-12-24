use sea_orm::entity::prelude::*;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "transport_expenses")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    #[sea_orm(unique)]
    pub expense_number: String,
    pub daily_closing_id: Option<i32>,
    pub purchase_invoice_id: Option<i32>,
    pub payment_method_id: i32,
    pub treasury_account_id: i32,
    pub payment_method_code: String,
    pub amount: Decimal,
    pub carrier_name: Option<String>,
    pub reference_number: Option<String>,
    pub notes: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub created_at: DateTimeWithTimeZone,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
