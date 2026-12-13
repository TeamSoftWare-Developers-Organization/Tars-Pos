use chrono::Local;
use serde::{Deserialize, Serialize};
use std::env;
use std::path::PathBuf;
use tokio::fs;
use tokio::process::Command;

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupResult {
    pub success: bool,
    pub file_path: String,
    pub file_size_bytes: u64,
    pub created_at: String,
    pub message: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiEngineResult {
    pub success: bool,
    pub task: String,
    pub insights_count: usize,
    pub summary: String,
    pub recommendations: Vec<serde_json::Value>,
}

/// تسجيل نتيجة النسخ الاحتياطي أو الاستعادة في جدول backup_logs
async fn log_backup_event(
    file_path: &str,
    file_size_bytes: i32,
    status: &str,
    engine: &str,
    message: &str,
) {
    if let Ok(client) = crate::db::connect_db().await {
        let _ = client
            .execute(
                "INSERT INTO backup_logs (file_path, file_size_bytes, status, engine, message)
                 VALUES ($1, $2, $3::backup_status, $4, $5)",
                &[&file_path, &file_size_bytes, &status, &engine, &message],
            )
            .await;
    }
}

/// تشغيل النسخ الاحتياطي المحلي لقاعدة بيانات tars_pos_db عبر pg_dump وحفظها في TARS_BACKUP_DIR مع تسجيلها في backup_logs
pub async fn run_database_backup() -> Result<BackupResult, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL")
        .map_err(|_| "متغير DATABASE_URL غير مضبوط في البيئة.".to_string())?;
    let backup_dir_str = env::var("TARS_BACKUP_DIR").unwrap_or_else(|_| "./backups".to_string());

    let backup_dir = PathBuf::from(&backup_dir_str);
    fs::create_dir_all(&backup_dir)
        .await
        .map_err(|e| format!("تعذر إنشاء مجلد النسخ الاحتياطي '{}': {}", backup_dir_str, e))?;

    let now = Local::now();
    let timestamp = now.format("%Y%m%d_%H%M%S").to_string();
    let filename = format!("tars_pos_backup_{}.sql", timestamp);
    let file_path = backup_dir.join(&filename);
    let file_path_str = file_path.to_string_lossy().to_string();

    let output = Command::new("pg_dump")
        .arg("--dbname")
        .arg(&database_url)
        .arg("--format=plain")
        .arg("--no-owner")
        .arg("--no-privileges")
        .arg("--file")
        .arg(&file_path)
        .output()
        .await
        .map_err(|e| format!("تعذر تشغيل أداة pg_dump (تأكد من تثبيت PostgreSQL client): {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let err_msg = format!("فشل النسخ الاحتياطي عبر pg_dump: {}", stderr);
        log_backup_event(&file_path_str, 0, "failed", "pg_dump", &err_msg).await;
        return Err(err_msg);
    }

    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| format!("تم النسخ ولكن تعذر قراءة معلومات الملف: {}", e))?;

    let msg = format!("تم إنشاء النسخة الاحتياطية لنظام Tars POS بنجاح ({})", filename);
    log_backup_event(
        &file_path_str,
        metadata.len() as i32,
        "success",
        "pg_dump",
        &msg,
    )
    .await;

    Ok(BackupResult {
        success: true,
        file_path: file_path_str,
        file_size_bytes: metadata.len(),
        created_at: now.to_rfc3339(),
        message: msg,
    })
}

/// استعادة نسخة احتياطية عبر psql وتسجيل العملية في backup_logs
pub async fn restore_database_backup_file(file_path: String) -> Result<String, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL")
        .map_err(|_| "متغير DATABASE_URL غير مضبوط في البيئة.".to_string())?;

    let output = Command::new("psql")
        .arg(&database_url)
        .arg("-v")
        .arg("ON_ERROR_STOP=1")
        .arg("-f")
        .arg(&file_path)
        .output()
        .await
        .map_err(|e| format!("تعذر تشغيل أداة psql للاستعادة: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let err_msg = format!("فشل استعادة النسخة الاحتياطية: {}", stderr);
        log_backup_event(&file_path, 0, "failed", "psql", &err_msg).await;
        return Err(err_msg);
    }

    let msg = format!("تمت استعادة قاعدة البيانات بنجاح من: {}", file_path);
    log_backup_event(&file_path, 0, "success", "psql", &msg).await;
    Ok(msg)
}

/// تشغيل محرك الذكاء الاصطناعي المحلي بـ Python (TARS_AI_SCRIPT_PATH) وقراءة توصياته بصيغة JSON
pub async fn invoke_python_ai_engine(task: Option<String>) -> Result<AiEngineResult, String> {
    let _ = dotenvy::dotenv();
    let script_path =
        env::var("TARS_AI_SCRIPT_PATH").unwrap_or_else(|_| "./ai-engine/main.py".to_string());
    let task_name = task.unwrap_or_else(|| "full_analysis".to_string());

    let output = Command::new("python3")
        .arg(&script_path)
        .arg("--task")
        .arg(&task_name)
        .output()
        .await
        .map_err(|e| {
            format!(
                "تعذر تشغيل محرك الذكاء الاصطناعي Python على المسار '{}': {}",
                script_path, e
            )
        })?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "أنهى محرك الذكاء الاصطناعي العمل بخطأ: {}",
            stderr.trim()
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed: AiEngineResult = serde_json::from_str(stdout.trim()).map_err(|e| {
        format!(
            "تعذر تحليل مخرجات JSON من محرك Python: {} | المخرجات: {}",
            e,
            stdout.trim()
        )
    })?;

    Ok(parsed)
}
