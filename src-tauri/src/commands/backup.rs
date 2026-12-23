use chrono::Local;
use serde::{Deserialize, Serialize};
use std::env;
use std::fs::{self, File};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;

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

fn new_hidden_command(program: &str) -> Command {
    let mut cmd = Command::new(resolve_pg_tool(program));
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    cmd
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupRequest {
    pub file_path: String,
    pub confirmed: bool,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RestoreBackupResult {
    pub success: bool,
    pub restored_from: String,
    pub detected_format: String, // "pg_restore (PGDMP)" | "psql (.sql)"
    pub safety_backup_path: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BackupFormat {
    CustomPgDump,
    PlainSql,
}

/// التحقق المسبق من التأكيد ووجود الملف وصلاحية قراءته وحجمه (> 0) واكتشاف صيغته
pub fn validate_restore_file(
    file_path: &str,
    confirmed: bool,
) -> Result<(PathBuf, BackupFormat), String> {
    if !confirmed {
        return Err(
            "يجب تأكيد عملية الاستعادة صراحةً (confirmed = true) قبل استبدال بيانات قاعدة البيانات."
                .to_string(),
        );
    }

    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return Err("مسار ملف النسخة الاحتياطية فارغ.".to_string());
    }

    let path = PathBuf::from(trimmed);
    if !path.exists() || !path.is_file() {
        return Err(format!("ملف النسخة الاحتياطية غير موجود: '{}'", trimmed));
    }

    let meta = fs::metadata(&path)
        .map_err(|e| format!("تعذر قراءة معلومات ملف النسخة الاحتياطية: {}", e))?;
    if meta.len() == 0 {
        return Err(format!(
            "ملف النسخة الاحتياطية فارغ (0 بايت) ولا يمكن استعادته: '{}'",
            trimmed
        ));
    }

    let mut file = File::open(&path)
        .map_err(|e| format!("لا توجد صلاحية لقراءة ملف النسخة الاحتياطية: {}", e))?;
    let mut header = [0u8; 5];
    let bytes_read = file
        .read(&mut header)
        .map_err(|e| format!("تعذر قراءة ترويسة ملف النسخة الاحتياطية: {}", e))?;

    let format = if bytes_read == 5 && &header == b"PGDMP" {
        BackupFormat::CustomPgDump
    } else {
        BackupFormat::PlainSql
    };

    Ok((path, format))
}

/// تنفيذ الاستعادة الآمنة المتزامنة (تُستدعى داخل tokio::task::spawn_blocking)
pub fn restore_backup_blocking(
    req: RestoreBackupRequest,
    database_url: &str,
    backup_dir: &Path,
) -> Result<RestoreBackupResult, String> {
    let (file_path, format) = validate_restore_file(&req.file_path, req.confirmed)?;

    // 1. أخذ نسخة أمان فورية (pre_restore_safety) قبل الاستبدال
    fs::create_dir_all(backup_dir)
        .map_err(|e| format!("تعذر إنشاء مجلد نسخ الأمان: {}", e))?;
    let ts = Local::now().format("%Y%m%d_%H%M%S");
    let safety_path = backup_dir.join(format!("pre_restore_safety_{}.sql", ts));
    let safety_path_str = safety_path.to_string_lossy().to_string();

    let safety_out = new_hidden_command("pg_dump")
        .arg("--dbname")
        .arg(database_url)
        .arg("--format=plain")
        .arg("--no-owner")
        .arg("--no-privileges")
        .arg("--file")
        .arg(&safety_path)
        .output()
        .map_err(|e| format!("فشل تشغيل pg_dump لأخذ نسخة الأمان المسبقة: {}", e))?;

    if !safety_out.status.success() {
        let stderr = String::from_utf8_lossy(&safety_out.stderr).trim().to_string();
        return Err(format!(
            "توقفت الاستعادة لأن أخذ نسخة الأمان المسبقة (pre_restore_safety) فشل: {}",
            stderr
        ));
    }

    // 2. تنفيذ الاستعادة بالأداة المطابقة لصيغة الملف
    let (engine_label, output) = match format {
        BackupFormat::CustomPgDump => {
            let out = new_hidden_command("pg_restore")
                .arg("--dbname")
                .arg(database_url)
                .arg("--clean")
                .arg("--if-exists")
                .arg("--no-owner")
                .arg("--no-privileges")
                .arg(&file_path)
                .output()
                .map_err(|e| format!("تعذر تشغيل أداة pg_restore: {}", e))?;
            ("pg_restore (PGDMP)", out)
        }
        BackupFormat::PlainSql => {
            let out = new_hidden_command("psql")
                .arg(database_url)
                .arg("-v")
                .arg("ON_ERROR_STOP=1")
                .arg("-f")
                .arg(&file_path)
                .output()
                .map_err(|e| format!("تعذر تشغيل أداة psql: {}", e))?;
            ("psql (.sql)", out)
        }
    };

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "فشلت الاستعادة عبر {} (نسخة الأمان محفوظة في {}): {}",
            engine_label, safety_path_str, stderr
        ));
    }

    Ok(RestoreBackupResult {
        success: true,
        restored_from: req.file_path,
        detected_format: engine_label.to_string(),
        safety_backup_path: safety_path_str,
        message: format!(
            "تمت استعادة قاعدة البيانات بنجاح عبر {} بعد حفظ نسخة أمان مسبقة.",
            engine_label
        ),
    })
}

/// الدالة غير الحاجبة (async) لأمر Tauri `restore_database_backup`
pub async fn restore_database_backup_safe(
    request: RestoreBackupRequest,
) -> Result<RestoreBackupResult, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL")
        .map_err(|_| "متغير DATABASE_URL غير مضبوط في البيئة.".to_string())?;
    let backup_dir = PathBuf::from(
        env::var("TARS_BACKUP_DIR").unwrap_or_else(|_| "./backups".to_string()),
    );

    tokio::task::spawn_blocking(move || restore_backup_blocking(request, &database_url, &backup_dir))
        .await
        .map_err(|e| format!("خطأ في خيط الاستعادة: {}", e))?
}

/// فتح نافذة اختيار ملف نسخة احتياطية (.sql / .dump / .tarsenc) وإرجاع المسار الكامل
pub fn pick_backup_file_blocking() -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        let initial_dir_script = match env::current_dir() {
            Ok(cwd) => {
                let backups_dir = cwd.join("backups");
                if backups_dir.is_dir() {
                    let escaped = backups_dir.to_string_lossy().replace('\'', "''");
                    format!("$dlg.InitialDirectory = '{}';", escaped)
                } else {
                    String::new()
                }
            }
            Err(_) => String::new(),
        };

        let ps_script = format!(
            "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; \
            Add-Type -AssemblyName System.Windows.Forms; \
            $dlg = New-Object System.Windows.Forms.OpenFileDialog; \
            $dlg.Title = 'Select Backup File (.sql / .dump)'; \
            $dlg.Filter = 'Backup Files (*.sql;*.dump;*.tarsenc)|*.sql;*.dump;*.tarsenc|SQL Files (*.sql)|*.sql|Dump Files (*.dump)|*.dump|All Files (*.*)|*.*'; \
            $dlg.CheckFileExists = $true; \
            {} \
            if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ [Console]::Write($dlg.FileName) }}",
            initial_dir_script
        );

        let mut cmd = Command::new("powershell.exe");
        cmd.creation_flags(0x08000000);
        let output = cmd
            .args(["-NoProfile", "-STA", "-Command", &ps_script])
            .output()
            .map_err(|e| format!("تعذر فتح نافذة اختيار الملف: {}", e))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(format!("فشل مستعرض الملفات: {}", stderr));
        }

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            return Ok(None);
        }
        return Ok(Some(selected));
    }

    #[cfg(not(target_os = "windows"))]
    {
        let output = Command::new("zenity")
            .args([
                "--file-selection",
                "--title=اختر ملف النسخة الاحتياطية",
                "--file-filter=Backup files | *.sql *.dump *.tarsenc",
                "--file-filter=All files | *",
            ])
            .output()
            .or_else(|_| {
                Command::new("kdialog")
                    .args([
                        "--getopenfilename",
                        ".",
                        "*.sql *.dump *.tarsenc|Backup Files",
                    ])
                    .output()
            })
            .map_err(|e| format!("تعذر فتح مستعرض الملفات: {}", e))?;

        if !output.status.success() {
            return Ok(None);
        }

        let selected = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if selected.is_empty() {
            Ok(None)
        } else {
            Ok(Some(selected))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::NamedTempFile;

    #[test]
    fn test_restore_rejects_without_confirmation() {
        let err = validate_restore_file("/tmp/anything.sql", false)
            .expect_err("يجب رفض الاستعادة عند غياب التأكيد");
        assert!(err.contains("confirmed = true"));
    }

    #[test]
    fn test_restore_rejects_missing_file() {
        let err = validate_restore_file("/tmp/tars_missing_backup_99999.sql", true)
            .expect_err("يجب رفض الاستعادة عند عدم وجود الملف");
        assert!(err.contains("غير موجود"));
    }

    #[test]
    fn test_restore_rejects_empty_file() {
        let empty = NamedTempFile::new().expect("temp file");
        let err = validate_restore_file(empty.path().to_str().unwrap(), true)
            .expect_err("يجب رفض الملف الفارغ");
        assert!(err.contains("فارغ"));
    }

    #[test]
    fn test_restore_detects_pgdmp_and_sql_formats() {
        let mut pgdmp = NamedTempFile::new().expect("temp pgdmp");
        pgdmp.write_all(b"PGDMP\x01\x0e\x00").unwrap();
        let (_, fmt1) = validate_restore_file(pgdmp.path().to_str().unwrap(), true).unwrap();
        assert_eq!(fmt1, BackupFormat::CustomPgDump);

        let mut sql = NamedTempFile::new().expect("temp sql");
        sql.write_all(b"-- PostgreSQL database dump\nSELECT 1;\n").unwrap();
        let (_, fmt2) = validate_restore_file(sql.path().to_str().unwrap(), true).unwrap();
        assert_eq!(fmt2, BackupFormat::PlainSql);
    }
}
