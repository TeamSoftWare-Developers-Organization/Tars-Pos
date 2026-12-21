use std::fs::OpenOptions;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

static LAST_PG_DIAGNOSTIC: OnceLock<Mutex<Option<String>>> = OnceLock::new();

pub fn set_last_pg_diagnostic(msg: String) {
    let lock = LAST_PG_DIAGNOSTIC.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        *guard = Some(msg);
    }
}

pub fn get_last_pg_diagnostic() -> Option<String> {
    let lock = LAST_PG_DIAGNOSTIC.get_or_init(|| Mutex::new(None));
    lock.lock().ok().and_then(|g| g.clone())
}

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn new_pg_command(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

fn append_startup_log(data_dir: &Path, line: &str) {
    let log_dir = data_dir.parent().unwrap_or(data_dir);
    let _ = std::fs::create_dir_all(log_dir);
    let log_path = log_dir.join("embedded_pg_startup.log");
    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "{}", line);
    }
}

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

/// إزالة البادئة \\?\ على Windows لأن initdb.exe وpg_ctl.exe يفشلان عند تحويلها إلى //?/
fn strip_windows_verbatim_prefix(p: PathBuf) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        let s = p.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    p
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
                return strip_windows_verbatim_prefix(c);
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
    new_pg_command(&bin)
        .arg("-h")
        .arg(&cfg.host)
        .arg("-p")
        .arg(cfg.port.to_string())
        .status()
        .map(|s| s.success())
        .unwrap_or(false)
}

/// تهيئة مجلد بيانات PostgreSQL تلقائياً عند أول تشغيل (initdb)
fn ensure_pg_data_initialized(cfg: &EmbeddedPgConfig) -> Result<(), String> {
    if cfg.data_dir.join("PG_VERSION").exists() {
        return Ok(());
    }

    std::fs::create_dir_all(&cfg.data_dir).map_err(|e| {
        format!(
            "تعذر إنشاء مجلد بيانات PostgreSQL '{}': {}",
            cfg.data_dir.display(),
            e
        )
    })?;

    let initdb = pg_binary(&cfg.bin_dir, "initdb");
    append_startup_log(
        &cfg.data_dir,
        &format!(
            "[initdb] bin={} data_dir={}",
            initdb.display(),
            cfg.data_dir.display()
        ),
    );
    let output = new_pg_command(&initdb)
        .arg("-D")
        .arg(&cfg.data_dir)
        .arg("-U")
        .arg("postgres")
        .arg("-E")
        .arg("UTF8")
        .arg("--locale=C")
        .arg("--auth=trust")
        .output()
        .map_err(|e| format!("تعذر تشغيل initdb من '{}': {}", initdb.display(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        append_startup_log(&cfg.data_dir, &format!("[initdb ERROR] {}", stderr));
        return Err(format!("فشل تهيئة قاعدة البيانات (initdb): {}", stderr));
    }

    append_startup_log(&cfg.data_dir, "[initdb] OK");
    Ok(())
}

fn run_psql_sql(
    psql: &Path,
    cfg: &EmbeddedPgConfig,
    user: &str,
    db: &str,
    sql: &str,
) -> Result<String, String> {
    let output = new_pg_command(psql)
        .args([
            "-h",
            &cfg.host,
            "-p",
            &cfg.port.to_string(),
            "-U",
            user,
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
            "-tAc",
            sql,
        ])
        .output()
        .map_err(|e| format!("تعذر تشغيل psql '{}': {}", psql.display(), e))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(stderr);
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

fn resolve_superuser_name(psql: &Path, cfg: &EmbeddedPgConfig) -> Result<String, String> {
    for candidate in ["postgres", "tars_user"] {
        if run_psql_sql(psql, cfg, candidate, "postgres", "SELECT 1;").is_ok() {
            append_startup_log(
                &cfg.data_dir,
                &format!("[provision] connected as superuser '{}'", candidate),
            );
            return Ok(candidate.to_string());
        }
    }
    let msg = "تعذر الاتصال بخادم PostgreSQL المدمج بصلاحيات superuser (postgres أو tars_user).".to_string();
    append_startup_log(&cfg.data_dir, &format!("[provision ERROR] {}", msg));
    set_last_pg_diagnostic(msg.clone());
    Err(msg)
}

/// إنشاء الدور tars_user وقاعدة البيانات tars_pos_db وتطبيق ملفات الهجرة SQL تلقائياً بشكل idempotent
pub fn ensure_database_and_migrations(
    cfg: &EmbeddedPgConfig,
    resource_dir: Option<&Path>,
) -> Result<(), String> {
    let psql = pg_binary(&cfg.bin_dir, "psql");
    let superuser = resolve_superuser_name(&psql, cfg)?;

    // 1. إنشاء أو تحديث الدور tars_user مع LOGIN وكلمة المرور المطابقة لسلسلة الاتصال (Idempotent)
    let role_sql = "DO $$ BEGIN \
        IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tars_user') THEN \
            CREATE ROLE tars_user WITH LOGIN SUPERUSER PASSWORD 'strong_password'; \
        ELSE \
            ALTER ROLE tars_user WITH LOGIN PASSWORD 'strong_password'; \
        END IF; \
    END $$;";

    if let Err(err) = run_psql_sql(&psql, cfg, &superuser, "postgres", role_sql) {
        let msg = format!("فشل إنشاء/تهيئة الدور tars_user: {}", err);
        append_startup_log(&cfg.data_dir, &format!("[role ERROR] {}", msg));
        set_last_pg_diagnostic(msg.clone());
        return Err(msg);
    }
    append_startup_log(&cfg.data_dir, "[role] tars_user ready");

    // 2. التحقق من وجود قاعدة البيانات tars_pos_db وإنشاؤها بملكية tars_user ومنح الصلاحيات كاملة
    let db_exists = run_psql_sql(
        &psql,
        cfg,
        &superuser,
        "postgres",
        "SELECT 1 FROM pg_database WHERE datname = 'tars_pos_db'",
    )
    .map(|out| out == "1")
    .map_err(|e| {
        let msg = format!("تعذر فحص وجود قاعدة البيانات tars_pos_db: {}", e);
        append_startup_log(&cfg.data_dir, &format!("[db-check ERROR] {}", msg));
        set_last_pg_diagnostic(msg.clone());
        msg
    })?;

    if !db_exists {
        if let Err(err) = run_psql_sql(
            &psql,
            cfg,
            &superuser,
            "postgres",
            "CREATE DATABASE tars_pos_db OWNER tars_user;",
        ) {
            let msg = format!("فشل إنشاء قاعدة البيانات tars_pos_db: {}", err);
            append_startup_log(&cfg.data_dir, &format!("[db-create ERROR] {}", msg));
            set_last_pg_diagnostic(msg.clone());
            return Err(msg);
        }
        append_startup_log(&cfg.data_dir, "[db] created tars_pos_db owned by tars_user");
    }

    let grant_db_sql = "ALTER DATABASE tars_pos_db OWNER TO tars_user; GRANT ALL PRIVILEGES ON DATABASE tars_pos_db TO tars_user;";
    if let Err(err) = run_psql_sql(&psql, cfg, &superuser, "postgres", grant_db_sql) {
        append_startup_log(&cfg.data_dir, &format!("[db-grant WARN] {}", err));
    }
    if let Err(err) = run_psql_sql(
        &psql,
        cfg,
        &superuser,
        "tars_pos_db",
        "GRANT ALL ON SCHEMA public TO tars_user;",
    ) {
        append_startup_log(&cfg.data_dir, &format!("[schema-grant WARN] {}", err));
    }

    // 3. تطبيق جميع ملفات الهجرة (*.sql) بالترتيب عند الحاجة (Idempotent)
    if !db_exists {
        let mut migration_dirs: Vec<PathBuf> = Vec::new();
        if let Some(res) = resource_dir {
            migration_dirs.push(res.join("drizzle").join("migrations"));
            migration_dirs.push(res.join("_up_").join("drizzle").join("migrations"));
            migration_dirs.push(res.join("migrations"));
        }
        migration_dirs.push(PathBuf::from("./drizzle/migrations"));
        migration_dirs.push(PathBuf::from("../drizzle/migrations"));

        if let Some(mig_dir) = migration_dirs.into_iter().find(|d| d.exists() && d.is_dir()) {
            if let Ok(entries) = std::fs::read_dir(&mig_dir) {
                let mut sql_files: Vec<PathBuf> = entries
                    .filter_map(|e| e.ok().map(|x| x.path()))
                    .filter(|p| p.extension().and_then(|s| s.to_str()) == Some("sql"))
                    .collect();
                sql_files.sort();

                for sql_file in sql_files {
                    let out = new_pg_command(&psql)
                        .args([
                            "-h",
                            &cfg.host,
                            "-p",
                            &cfg.port.to_string(),
                            "-U",
                            "tars_user",
                            "-d",
                            "tars_pos_db",
                            "-f",
                        ])
                        .arg(&sql_file)
                        .output();
                    match out {
                        Ok(res) if res.status.success() => {
                            append_startup_log(
                                &cfg.data_dir,
                                &format!("[migration OK] {}", sql_file.display()),
                            );
                        }
                        Ok(res) => {
                            let err = String::from_utf8_lossy(&res.stderr).trim().to_string();
                            append_startup_log(
                                &cfg.data_dir,
                                &format!("[migration WARN] {}: {}", sql_file.display(), err),
                            );
                        }
                        Err(e) => {
                            append_startup_log(
                                &cfg.data_dir,
                                &format!("[migration ERROR] {}: {}", sql_file.display(), e),
                            );
                        }
                    }
                }
            }
        }
    }

    Ok(())
}

/// تشغيل خادم PostgreSQL المدمج عند الإقلاع إذا لم يكن هناك خادم نشط مسبقاً على نفس المنفذ
pub fn start_embedded_postgres(cfg: &EmbeddedPgConfig) -> Result<bool, String> {
    append_startup_log(
        &cfg.data_dir,
        &format!(
            "[startup] bin_dir={} (exists={}) | data_dir={} | host={}:{}",
            cfg.bin_dir.display(),
            cfg.bin_dir.exists(),
            cfg.data_dir.display(),
            cfg.host,
            cfg.port
        ),
    );

    if is_ready(cfg) {
        append_startup_log(
            &cfg.data_dir,
            "[startup] PostgreSQL already listening on configured host:port (external/existing instance).",
        );
        return Ok(false);
    }

    if !cfg.bin_dir.exists() {
        let msg = format!(
            "مجلد ثنائيات PostgreSQL المدمج غير موجود في '{}'",
            cfg.bin_dir.display()
        );
        append_startup_log(&cfg.data_dir, &format!("[startup ERROR] {}", msg));
        set_last_pg_diagnostic(msg.clone());
        return Err(msg);
    }

    if let Err(e) = ensure_pg_data_initialized(cfg) {
        set_last_pg_diagnostic(e.clone());
        return Err(e);
    }

    // تنظيف آمن لملف postmaster.pid العالق بعد إغلاق مفاجئ (طالما الخادم غير نشط)
    let pid_file = cfg.data_dir.join("postmaster.pid");
    if pid_file.exists() {
        append_startup_log(
            &cfg.data_dir,
            "[pg_ctl] إزالة ملف postmaster.pid عالق قبل بدء التشغيل.",
        );
        let _ = std::fs::remove_file(&pid_file);
    }

    let pg_ctl = pg_binary(&cfg.bin_dir, "pg_ctl");
    let log_file = cfg.data_dir.join("postgres.log");
    let opts = format!("-p {} -h {}", cfg.port, cfg.host);

    // استخدام Stdio::null() مع -W يمنع تعليق عملية pg_ctl على Windows بسبب وراثة postgres.exe لأنابيب stdout/stderr
    let status = new_pg_command(&pg_ctl)
        .arg("start")
        .arg("-W")
        .arg("-D")
        .arg(&cfg.data_dir)
        .arg("-l")
        .arg(&log_file)
        .arg("-o")
        .arg(&opts)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("تعذر تشغيل pg_ctl من '{}': {}", pg_ctl.display(), e))?;

    if !status.success() {
        let log_tail = std::fs::read_to_string(&log_file)
            .unwrap_or_default()
            .lines()
            .rev()
            .take(5)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<Vec<_>>()
            .join(" | ");
        append_startup_log(&cfg.data_dir, &format!("[pg_ctl ERROR] status={:?} log={}", status.code(), log_tail));
        return Err(format!("فشل بدء خادم PostgreSQL المدمج: {}", log_tail));
    }

    for _ in 0..40 {
        if is_ready(cfg) {
            append_startup_log(&cfg.data_dir, "[pg_ctl] PostgreSQL ready.");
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
    let status = new_pg_command(&pg_ctl)
        .arg("stop")
        .arg("-D")
        .arg(&cfg.data_dir)
        .arg("-m")
        .arg("fast")
        .arg("-t")
        .arg("5")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map_err(|e| format!("تعذر إيقاف خادم PostgreSQL المدمج عبر pg_ctl: {}", e))?;

    if !status.success() {
        return Err(format!(
            "فشل إيقاف خادم PostgreSQL المدمج (رمز الخروج: {:?})",
            status.code()
        ));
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
