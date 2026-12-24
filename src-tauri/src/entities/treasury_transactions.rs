use sea_orm::entity::prelude::*;

use super::enums::TreasuryTxType;

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "treasury_transactions")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub treasury_account_id: i32,
    pub payment_method_id: Option<i32>,
    pub daily_closing_id: Option<i32>,
    pub tx_type: TreasuryTxType,
    pub category: String,
    pub amount: Decimal,
    pub balance_after: Decimal,
    pub reference_type: Option<String>,
    pub reference_id: Option<i32>,
    pub external_ref_number: Option<String>,
    pub description: Option<String>,
    pub created_by_user_id: Option<i32>,
    pub created_at: DateTime,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
