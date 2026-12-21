use chrono::Local;
use serde::{Deserialize, Serialize};
use std::env;
use std::path::PathBuf;
use tokio::fs;
use tokio::process::Command;

fn resolve_pg_tool(program: &str) -> PathBuf {
    let exe_name = if cfg!(windows) && !program.ends_with(".exe") {
        format!("{}.exe", program)
    } else {
        program.to_string()
    };
    if let Ok(pg_bin_dir) = env::var("PG_BIN_DIR") {
        let candidate = PathBuf::from(pg_bin_dir).join(&exe_name);
        if candidate.is_file() {
            return candidate;
        }
    }
    PathBuf::from(program)
}

fn new_hidden_tokio_command(program: &str) -> Command {
    let mut cmd = Command::new(resolve_pg_tool(program));
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    cmd
}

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

    let output = new_hidden_tokio_command("pg_dump")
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

    let output = new_hidden_tokio_command("psql")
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

    let output = new_hidden_tokio_command("python3")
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

// ==========================================
// إدارة بروفايلات النسخ الاحتياطي لقواعد البيانات المتعددة
// ==========================================

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupProfileDto {
    pub id: i32,
    pub name: String,
    pub db_type: String, // "postgresql" | "sqlite" | "mysql"
    pub host: Option<String>,
    pub port: Option<i32>,
    pub database_name: Option<String>,
    pub username: Option<String>,
    pub sqlite_file_path: Option<String>,
    pub backup_dir: String,
    pub is_default: bool,
    pub last_backup_at: Option<String>,
    pub last_status: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveBackupProfileRequest {
    pub id: Option<i32>,
    pub name: String,
    pub db_type: String, // "postgresql" | "sqlite" | "mysql"
    pub host: Option<String>,
    pub port: Option<i32>,
    pub database_name: Option<String>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub sqlite_file_path: Option<String>,
    pub backup_dir: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupLogDto {
    pub id: i32,
    pub file_path: String,
    pub file_size_bytes: i32,
    pub status: String,
    pub engine: String,
    pub message: Option<String>,
    pub created_at: String,
}

pub async fn list_backup_profiles_db() -> Result<Vec<BackupProfileDto>, String> {
    let client = crate::db::connect_db().await?;
    crate::db::ensure_accounting_schema(&client).await?;

    let rows = client
        .query(
            "SELECT id, name, db_type, host, port, database_name, username, sqlite_file_path,
                    backup_dir, is_default, last_backup_at::text, last_status
             FROM backup_profiles
             WHERE is_active = true
             ORDER BY is_default DESC, id ASC",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب إعدادات النسخ الاحتياطي: {}", e))?;

    Ok(rows
        .into_iter()
        .map(|r| BackupProfileDto {
            id: r.get(0),
            name: r.get(1),
            db_type: r.get(2),
            host: r.get(3),
            port: r.get(4),
            database_name: r.get(5),
            username: r.get(6),
            sqlite_file_path: r.get(7),
            backup_dir: r.get(8),
            is_default: r.get(9),
            last_backup_at: r.get(10),
            last_status: r.get(11),
        })
        .collect())
}

pub async fn save_backup_profile_db(
    req: SaveBackupProfileRequest,
) -> Result<BackupProfileDto, String> {
    if req.name.trim().is_empty() {
        return Err("اسم إعداد النسخ الاحتياطي مطلوب.".to_string());
    }
    match req.db_type.as_str() {
        "postgresql" | "sqlite" | "mysql" => {}
        other => return Err(format!("نوع قاعدة البيانات غير مدعوم: '{}'", other)),
    }
    if req.db_type == "sqlite"
        && req
            .sqlite_file_path
            .as_ref()
            .map(|p| p.trim().is_empty())
            .unwrap_or(true)
    {
        return Err("يرجى تحديد مسار ملف قاعدة بيانات SQLite.".to_string());
    }

    let client = crate::db::connect_db().await?;
    crate::db::ensure_accounting_schema(&client).await?;

    let backup_dir = if req.backup_dir.trim().is_empty() {
        "./backups".to_string()
    } else {
        req.backup_dir.trim().to_string()
    };

    if req.is_default {
        let _ = client
            .execute("UPDATE backup_profiles SET is_default = false", &[])
            .await;
    }

    let row = if let Some(id) = req.id {
        client
            .query_one(
                "UPDATE backup_profiles
                 SET name = $2, db_type = $3, host = $4, port = $5, database_name = $6,
                     username = $7, password = COALESCE($8, password), sqlite_file_path = $9,
                     backup_dir = $10, is_default = $11
                 WHERE id = $1
                 RETURNING id, name, db_type, host, port, database_name, username, sqlite_file_path,
                           backup_dir, is_default, last_backup_at::text, last_status",
                &[
                    &id,
                    &req.name.trim(),
                    &req.db_type,
                    &req.host,
                    &req.port,
                    &req.database_name,
                    &req.username,
                    &req.password,
                    &req.sqlite_file_path,
                    &backup_dir,
                    &req.is_default,
                ],
            )
            .await
            .map_err(|e| format!("فشل تحديث بروفايل النسخ الاحتياطي: {}", e))?
    } else {
        client
            .query_one(
                "INSERT INTO backup_profiles
                 (name, db_type, host, port, database_name, username, password, sqlite_file_path, backup_dir, is_default)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
                 RETURNING id, name, db_type, host, port, database_name, username, sqlite_file_path,
                           backup_dir, is_default, last_backup_at::text, last_status",
                &[
                    &req.name.trim(),
                    &req.db_type,
                    &req.host,
                    &req.port,
                    &req.database_name,
                    &req.username,
                    &req.password,
                    &req.sqlite_file_path,
                    &backup_dir,
                    &req.is_default,
                ],
            )
            .await
            .map_err(|e| format!("فشل إنشاء بروفايل النسخ الاحتياطي: {}", e))?
    };

    Ok(BackupProfileDto {
        id: row.get(0),
        name: row.get(1),
        db_type: row.get(2),
        host: row.get(3),
        port: row.get(4),
        database_name: row.get(5),
        username: row.get(6),
        sqlite_file_path: row.get(7),
        backup_dir: row.get(8),
        is_default: row.get(9),
        last_backup_at: row.get(10),
        last_status: row.get(11),
    })
}

pub async fn delete_backup_profile_db(profile_id: i32) -> Result<(), String> {
    let client = crate::db::connect_db().await?;
    client
        .execute("DELETE FROM backup_profiles WHERE id = $1", &[&profile_id])
        .await
        .map_err(|e| format!("فشل حذف البروفايل: {}", e))?;
    Ok(())
}

/// تنفيذ نسخة احتياطية فورية لبروفايل محدد (PostgreSQL / SQLite / MySQL)
pub async fn run_profile_backup_db(profile_id: i32) -> Result<BackupResult, String> {
    let client = crate::db::connect_db().await?;
    crate::db::ensure_accounting_schema(&client).await?;

    let row = client
        .query_opt(
            "SELECT name, db_type, host, port, database_name, username, password, sqlite_file_path, backup_dir
             FROM backup_profiles WHERE id = $1",
            &[&profile_id],
        )
        .await
        .map_err(|e| format!("خطأ في قراءة بروفايل النسخ الاحتياطي: {}", e))?
        .ok_or_else(|| format!("بروفايل النسخ الاحتياطي رقم {} غير موجود.", profile_id))?;

    let name: String = row.get(0);
    let db_type: String = row.get(1);
    let host: Option<String> = row.get(2);
    let port: Option<i32> = row.get(3);
    let db_name: Option<String> = row.get(4);
    let username: Option<String> = row.get(5);
    let password: Option<String> = row.get(6);
    let sqlite_path: Option<String> = row.get(7);
    let backup_dir_str: String = row.get(8);

    let backup_dir = PathBuf::from(&backup_dir_str);
    fs::create_dir_all(&backup_dir)
        .await
        .map_err(|e| format!("تعذر إنشاء مجلد الحفظ '{}': {}", backup_dir_str, e))?;

    let now = Local::now();
    let timestamp = now.format("%Y%m%d_%H%M%S").to_string();
    let safe_name: String = name
        .chars()
        .map(|c| if c.is_alphanumeric() || c == '_' || c == '-' { c } else { '_' })
        .collect();

    let (file_path, engine) = match db_type.as_str() {
        "postgresql" => {
            let file_path = backup_dir.join(format!("{}_pg_{}.sql", safe_name, timestamp));
            let _ = dotenvy::dotenv();
            let mut cmd = new_hidden_tokio_command("pg_dump");
            if let (Some(h), Some(db)) = (host.as_deref(), db_name.as_deref()) {
                if !h.trim().is_empty() && !db.trim().is_empty() {
                    cmd.arg("-h").arg(h.trim());
                    if let Some(p) = port {
                        cmd.arg("-p").arg(p.to_string());
                    }
                    if let Some(u) = username.as_deref().filter(|s| !s.trim().is_empty()) {
                        cmd.arg("-U").arg(u.trim());
                    }
                    if let Some(pw) = password.as_deref().filter(|s| !s.is_empty()) {
                        cmd.env("PGPASSWORD", pw);
                    }
                    cmd.arg(db.trim());
                } else if let Ok(url) = env::var("DATABASE_URL") {
                    cmd.arg("--dbname").arg(url);
                }
            } else if let Ok(url) = env::var("DATABASE_URL") {
                cmd.arg("--dbname").arg(url);
            } else {
                return Err("بيانات الاتصال بقاعدة بيانات PostgreSQL غير مكتملة.".to_string());
            }

            let output = cmd
                .arg("--format=plain")
                .arg("--no-owner")
                .arg("--no-privileges")
                .arg("--file")
                .arg(&file_path)
                .output()
                .await
                .map_err(|e| format!("تعذر تشغيل pg_dump: {}", e))?;

            if !output.status.success() {
                let err_msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
                log_backup_event(&file_path.to_string_lossy(), 0, "failed", "pg_dump", &err_msg)
                    .await;
                let _ = client
                    .execute(
                        "UPDATE backup_profiles SET last_backup_at = NOW(), last_status = 'failed' WHERE id = $1",
                        &[&profile_id],
                    )
                    .await;
                return Err(format!("فشل نسخ PostgreSQL: {}", err_msg));
            }
            (file_path, "pg_dump")
        }
        "sqlite" => {
            let src_path = sqlite_path
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "مسار ملف SQLite غير محدد.".to_string())?;
            let file_path = backup_dir.join(format!("{}_sqlite_{}.db", safe_name, timestamp));
            if let Err(e) = fs::copy(src_path, &file_path).await {
                let err_msg = format!("فشل نسخ ملف SQLite '{}': {}", src_path, e);
                log_backup_event(
                    &file_path.to_string_lossy(),
                    0,
                    "failed",
                    "sqlite_copy",
                    &err_msg,
                )
                .await;
                let _ = client
                    .execute(
                        "UPDATE backup_profiles SET last_backup_at = NOW(), last_status = 'failed' WHERE id = $1",
                        &[&profile_id],
                    )
                    .await;
                return Err(err_msg);
            }
            (file_path, "sqlite_copy")
        }
        "mysql" => {
            let db = db_name
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "اسم قاعدة بيانات MySQL/MariaDB مطلوب.".to_string())?;
            let file_path = backup_dir.join(format!("{}_mysql_{}.sql", safe_name, timestamp));
            let mut cmd = new_hidden_tokio_command("mysqldump");
            if let Some(h) = host.as_deref().filter(|s| !s.trim().is_empty()) {
                cmd.arg(format!("--host={}", h.trim()));
            }
            if let Some(p) = port {
                cmd.arg(format!("--port={}", p));
            }
            if let Some(u) = username.as_deref().filter(|s| !s.trim().is_empty()) {
                cmd.arg(format!("--user={}", u.trim()));
            }
            if let Some(pw) = password.as_deref().filter(|s| !s.is_empty()) {
                cmd.env("MYSQL_PWD", pw);
            }
            cmd.arg("--single-transaction")
                .arg(format!("--result-file={}", file_path.to_string_lossy()))
                .arg(db);

            let output = cmd
                .output()
                .await
                .map_err(|e| format!("تعذر تشغيل mysqldump (تأكد من تثبيت MySQL client): {}", e))?;

            if !output.status.success() {
                let err_msg = String::from_utf8_lossy(&output.stderr).trim().to_string();
                log_backup_event(&file_path.to_string_lossy(), 0, "failed", "mysqldump", &err_msg)
                    .await;
                let _ = client
                    .execute(
                        "UPDATE backup_profiles SET last_backup_at = NOW(), last_status = 'failed' WHERE id = $1",
                        &[&profile_id],
                    )
                    .await;
                return Err(format!("فشل نسخ MySQL/MariaDB: {}", err_msg));
            }
            (file_path, "mysqldump")
        }
        other => return Err(format!("نوع قاعدة بيانات غير معروف: '{}'", other)),
    };

    let metadata = fs::metadata(&file_path)
        .await
        .map_err(|e| format!("تعذر قراءة حجم النسخة الاحتياطية: {}", e))?;
    let file_path_str = file_path.to_string_lossy().to_string();
    let msg = format!("تم إنشاء النسخة الاحتياطية بنجاح ({}) عبر {}", name, engine);

    log_backup_event(&file_path_str, metadata.len() as i32, "success", engine, &msg).await;
    let _ = client
        .execute(
            "UPDATE backup_profiles SET last_backup_at = NOW(), last_status = 'success' WHERE id = $1",
            &[&profile_id],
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

pub async fn get_backup_logs_db() -> Result<Vec<BackupLogDto>, String> {
    let client = crate::db::connect_db().await?;
    let rows = client
        .query(
            "SELECT id, file_path, file_size_bytes, status::text, engine, message, created_at::text
             FROM backup_logs ORDER BY id DESC LIMIT 25",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب سجل النسخ الاحتياطي: {}", e))?;

    Ok(rows
        .into_iter()
        .map(|r| BackupLogDto {
            id: r.get(0),
            file_path: r.get(1),
            file_size_bytes: r.get(2),
            status: r.get(3),
            engine: r.get(4),
            message: r.get(5),
            created_at: r.get(6),
        })
        .collect())
}
