use sea_orm::entity::prelude::*;

#[derive(Debug, Clone, PartialEq, Eq, EnumIter, DeriveActiveEnum)]
#[sea_orm(rs_type = "String", db_type = "Enum", enum_name = "shift_status")]
pub enum ShiftStatus {
    #[sea_orm(string_value = "open")]
    Open,
    #[sea_orm(string_value = "closed")]
    Closed,
}

impl ShiftStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Closed => "closed",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, DeriveEntityModel)]
#[sea_orm(table_name = "daily_closings")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i32,
    pub business_date: Option<String>,
    pub closing_date: DateTime,
    pub opened_by_user_id: Option<i32>,
    pub closed_by_user_id: Option<i32>,
    pub status: ShiftStatus,
    pub opening_cash_balance: Decimal,
    pub expected_cash_total: Decimal,
    pub actual_cash_counted: Option<Decimal>,
    pub cash_difference: Decimal,
    pub expected_transfer: Decimal,
    pub actual_transfer: Decimal,
    pub transfer_variance: Decimal,
    pub expected_credit: Decimal,
    pub actual_credit: Decimal,
    pub credit_variance: Decimal,
    pub total_bank_transfers: Decimal,
    pub total_card_payments: Decimal,
    pub total_cash_receipts: Decimal,
    pub total_bank_receipts: Decimal,
    pub total_sales_returns: Decimal,
    pub total_sales: Decimal,
    pub total_expenses: Decimal,
    pub notes: Option<String>,
    pub opened_at: DateTime,
    pub closed_at: Option<DateTime>,
}

#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}

impl ActiveModelBehavior for ActiveModel {}
