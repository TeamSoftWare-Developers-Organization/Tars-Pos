use std::env;
use tokio_postgres::{Client, NoTls};

/// إنشاء اتصال مباشر مع قاعدة بيانات PostgreSQL (tars_pos_db)
pub async fn connect_db() -> Result<Client, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL").map_err(|_| {
        "متغير البيئة DATABASE_URL غير موجود في ملف .env".to_string()
    })?;

    let (client, connection) = tokio_postgres::connect(&database_url, NoTls)
        .await
        .map_err(|e| format!("فشل الاتصال بقاعدة بيانات tars_pos_db: {}", e))?;

    tokio::spawn(async move {
        if let Err(e) = connection.await {
            eprintln!("خطأ في اتصال PostgreSQL الخلفي: {}", e);
        }
    });

    Ok(client)
}

/// قراءة إعداد رقمي من جدول system_settings مع قيمة افتراضية آمنة
pub async fn get_setting_or_default(client: &Client, key: &str, default_val: &str) -> String {
    match client
        .query_opt("SELECT value FROM system_settings WHERE key = $1 LIMIT 1", &[&key])
        .await
    {
        Ok(Some(row)) => row.get::<_, String>(0),
        _ => default_val.to_string(),
    }
}
