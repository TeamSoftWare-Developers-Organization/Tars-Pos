use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Mutex;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct EmbeddedPgConfig {
    pub bin_dir: PathBuf,
    pub data_dir: PathBuf,
    pub host: String,
    pub port: u16,
    /// يُضبط على true فقط إذا كان Tars POS هو من شغّل الخادم المدمج (حتى لا نوقف خادماً خارجياً عند الإغلاق)
    pub started_by_app: bool,
}

pub struct PgRuntimeState {
    pub config: Mutex<EmbeddedPgConfig>,
}

impl Default for EmbeddedPgConfig {
    fn default() -> Self {
        let data_dir = default_pg_data_dir();
        Self {
            bin_dir: PathBuf::from("./pg-runtime/pgsql/bin"),
            data_dir,
            host: "127.0.0.1".to_string(),
            port: 5432,
            started_by_app: false,
        }
    }
}

/// تحديد مسار مستقر لبيانات PostgreSQL خارج مجلد التثبيت/الموارد
pub fn default_pg_data_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local_app_data).join("TarsPOS").join("pg-data");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home)
            .join(".local")
            .join("share")
            .join("TarsPOS")
            .join("pg-data");
    }
    PathBuf::from("./pg-data")
}

/// حل مسار مجلد الثنائيات (bin) من resource_dir أو من مجلد التطوير المحلي
pub fn resolve_pg_bin_dir(resource_dir: Option<&Path>) -> PathBuf {
    if let Some(res) = resource_dir {
        let candidates = [
            res.join("pg-runtime").join("pgsql").join("bin"),
            res.join("pgsql").join("bin"),
            res.join("_up_").join("pg-runtime").join("pgsql").join("bin"),
        ];
        for c in candidates {
            if c.exists() {
                return c;
            }
        }
    }

    let dev_candidates = [
        PathBuf::from("./pg-runtime/pgsql/bin"),
        PathBuf::from("../pg-runtime/pgsql/bin"),
    ];
    for c in dev_candidates {
        if c.exists() {
            return c;
        }
    }

    PathBuf::from("./pg-runtime/pgsql/bin")
}

fn pg_binary(bin_dir: &Path, name: &str) -> PathBuf {
    #[cfg(target_os = "windows")]
    let filename = format!("{}.exe", name);
    #[cfg(not(target_os = "windows"))]
    let filename = name.to_string();

    let direct = bin_dir.join(&filename);
    if direct.exists() {
        direct
    } else {
        PathBuf::from(filename)
    }
}

/// التحقق من جاهزية خادم PostgreSQL عبر pg_isready
pub fn is_ready(cfg: &EmbeddedPgConfig) -> bool {
    let bin = pg_binary(&cfg.bin_dir, "pg_isready");
    Command::new(bin)
        .arg("-h")
        .arg(&cfg.host)
        .arg("-p")
        .arg(cfg.port.to_string())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// تشغيل خادم PostgreSQL المدمج عند الإقلاع إذا لم يكن هناك خادم نشط مسبقاً على نفس المنفذ
pub fn start_embedded_postgres(cfg: &EmbeddedPgConfig) -> Result<bool, String> {
    if is_ready(cfg) {
        // يوجد خادم PostgreSQL يعمل بالفعل (مثلاً خدمة نظام على Fedora أو مثيل خارجي)
        return Ok(false);
    }

    if !cfg.data_dir.join("PG_VERSION").exists() {
        return Err(format!(
            "مجلد بيانات PostgreSQL غير مهيّأ بعد في '{}'. يرجى تشغيل سكربت التهيئة أولاً.",
            cfg.data_dir.display()
        ));
    }

    let pg_ctl = pg_binary(&cfg.bin_dir, "pg_ctl");
    let log_file = cfg.data_dir.join("postgres.log");
    let opts = format!("-p {} -h {}", cfg.port, cfg.host);

    let output = Command::new(&pg_ctl)
        .arg("start")
        .arg("-D")
        .arg(&cfg.data_dir)
        .arg("-l")
        .arg(&log_file)
        .arg("-o")
        .arg(&opts)
        .output()
        .map_err(|e| format!("تعذر تشغيل pg_ctl من '{}': {}", pg_ctl.display(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("فشل بدء خادم PostgreSQL المدمج: {}", stderr));
    }

    for _ in 0..30 {
        if is_ready(cfg) {
            return Ok(true);
        }
        std::thread::sleep(Duration::from_millis(250));
    }

    Err("انتهت مهلة انتظار جاهزية خادم PostgreSQL المدمج.".to_string())
}

/// إيقاف خادم PostgreSQL المدمج بأمان بوضع `-m fast` عند خروج التطبيق (فقط إذا كان التطبيق هو من شغّله)
pub fn stop_embedded_postgres(cfg: &EmbeddedPgConfig) -> Result<(), String> {
    if !cfg.started_by_app {
        return Ok(());
    }

    let pg_ctl = pg_binary(&cfg.bin_dir, "pg_ctl");
    let output = Command::new(&pg_ctl)
        .arg("stop")
        .arg("-D")
        .arg(&cfg.data_dir)
        .arg("-m")
        .arg("fast")
        .output()
        .map_err(|e| format!("تعذر إيقاف خادم PostgreSQL المدمج عبر pg_ctl: {}", e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("فشل إيقاف خادم PostgreSQL المدمج: {}", stderr));
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_embedded_pg_default_config_and_safe_stop_noop() {
        let cfg = EmbeddedPgConfig::default();
        assert_eq!(cfg.host, "127.0.0.1");
        assert_eq!(cfg.port, 5432);
        assert!(!cfg.started_by_app);
        // لا يوقف شيئاً إذا لم يكن التطبيق هو من شغّل الخادم
        assert!(stop_embedded_postgres(&cfg).is_ok());
    }
}
