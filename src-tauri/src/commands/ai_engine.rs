use serde::{Deserialize, Serialize};
use std::env;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RunAiEngineRequest {
    /// المهمة المطلوبة: full_analysis | reorder_forecast | margin_audit | anomaly_detection
    pub task: Option<String>,
    /// مسار مفسّر Python الاختياري (مثل ./ai-engine/.venv/bin/python)
    pub python_bin: Option<String>,
    /// مسار السكربت الاختياري (يقرأ افتراضياً من TARS_AI_SCRIPT_PATH أو ./ai-engine/main.py)
    pub script_path: Option<String>,
    /// المهلة الزمنية بالثواني قبل إنهاء العملية (افتراضياً 45 ثانية)
    pub timeout_seconds: Option<u64>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiEngineRunResult {
    pub success: bool,
    pub task: String,
    pub insights_count: usize,
    pub summary: String,
    pub recommendations: Vec<serde_json::Value>,
    pub exit_code: Option<i32>,
    pub duration_ms: u64,
    pub python_bin_used: String,
    pub script_path_used: String,
    pub stderr: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PythonAiPayload {
    pub success: bool,
    pub task: String,
    pub insights_count: usize,
    pub summary: String,
    pub recommendations: Vec<serde_json::Value>,
}

/// البحث عن الملف التنفيذي المدمج لمحرك الذكاء الاصطناعي (tars-ai-engine.exe على Windows)
/// داخل مجلد موارد التطبيق (resource_dir) أو مسارات التوزيع المحلية
pub fn resolve_bundled_ai_binary(resource_dir: Option<&Path>) -> Option<PathBuf> {
    let bin_name = if cfg!(windows) {
        "tars-ai-engine.exe"
    } else {
        "tars-ai-engine"
    };

    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(res) = resource_dir {
        candidates.push(res.join(bin_name));
        candidates.push(res.join("ai-engine").join("dist").join(bin_name));
        candidates.push(res.join("_up_").join("ai-engine").join("dist").join(bin_name));
    }
    candidates.push(PathBuf::from("./ai-engine/dist").join(bin_name));
    candidates.push(PathBuf::from("../ai-engine/dist").join(bin_name));

    candidates.into_iter().find(|p| p.exists() && p.is_file())
}

/// البحث عن عميل psql المدمج مع PostgreSQL لتمريره إلى محرك الذكاء الاصطناعي على Windows
pub fn resolve_bundled_psql_binary(resource_dir: Option<&Path>) -> Option<PathBuf> {
    let psql_name = if cfg!(windows) { "psql.exe" } else { "psql" };
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(res) = resource_dir {
        let clean_res = PathBuf::from(
            res.to_string_lossy()
                .trim_start_matches(r"\\?\")
                .to_string(),
        );
        candidates.push(clean_res.join("_up_").join("pg-runtime").join("pgsql").join("bin").join(psql_name));
        candidates.push(clean_res.join("pg-runtime").join("pgsql").join("bin").join(psql_name));
        candidates.push(clean_res.join("pgsql").join("bin").join(psql_name));
    }
    candidates.push(PathBuf::from("./pg-runtime/pgsql/bin").join(psql_name));
    candidates.push(PathBuf::from("../pg-runtime/pgsql/bin").join(psql_name));

    candidates.into_iter().find(|p| p.exists() && p.is_file())
}

/// اختيار مفسّر Python المناسب تلقائياً: الممرر صراحةً -> venv المحلي -> python3
pub fn resolve_python_bin(custom_bin: Option<&str>) -> String {
    if let Some(bin) = custom_bin {
        let trimmed = bin.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    let venv_candidates = [
        "./ai-engine/.venv/Scripts/python.exe",
        "../ai-engine/.venv/Scripts/python.exe",
        "./ai-engine/.venv/bin/python",
        "../ai-engine/.venv/bin/python",
        "./.venv/bin/python",
    ];
    for candidate in venv_candidates {
        if Path::new(candidate).exists() {
            return candidate.to_string();
        }
    }

    if cfg!(windows) {
        "python".to_string()
    } else {
        "python3".to_string()
    }
}

/// حل مسار سكربت main.py مع التحقق من وجوده فعلياً على القرص
pub fn resolve_ai_script_path(custom_path: Option<&str>) -> Result<PathBuf, String> {
    let _ = dotenvy::dotenv();
    let raw_path = custom_path
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| env::var("TARS_AI_SCRIPT_PATH").ok())
        .unwrap_or_else(|| "./ai-engine/main.py".to_string());

    let path = PathBuf::from(&raw_path);
    if path.exists() {
        return Ok(path);
    }

    // محاولة المسار النسبي عند التشغيل من داخل مجلد src-tauri
    let parent_fallback = PathBuf::from("..").join(&path);
    if parent_fallback.exists() {
        return Ok(parent_fallback);
    }

    Err(format!(
        "تعذر العثور على سكربت محرك الذكاء الاصطناعي المحلي في المسار: '{}'",
        raw_path
    ))
}

/// الدالة النواة المتزامنة لتشغيل سكربت Python مع مهلة زمنية (Timeout) وقراءة آمنة لـ stdout/stderr
/// مفصولة عن سياق Tauri وسهلة الاختبار المباشر في اختبارات الوحدة.
pub fn run_python_blocking(
    python_bin: &str,
    script_path: &Path,
    task_name: &str,
    database_url: &str,
    timeout: Duration,
) -> Result<AiEngineRunResult, String> {
    if !script_path.exists() {
        return Err(format!(
            "ملف سكربت الذكاء الاصطناعي غير موجود في المسار: '{}'",
            script_path.display()
        ));
    }

    let script_path_str = script_path.to_string_lossy().to_string();
    let started_at = Instant::now();

    // تمرير DATABASE_URL عبر متغير البيئة env فقط (وليس في args) لحمايته من الظهور في قائمة العمليات
    let mut cmd = Command::new(python_bin);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    let mut child = cmd
        .arg(script_path)
        .arg("--task")
        .arg(task_name)
        .env("DATABASE_URL", database_url)
        .env("PYTHONUNBUFFERED", "1")
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            format!(
                "فشل تشغيل مفسّر Python ('{}'): {}. تأكد من تثبيت Python أو صحة مسار venv.",
                python_bin, e
            )
        })?;

    // قراءة stdout و stderr في خيطين منفصلين لمنع امتلاء أنابيب النظام (Pipe Deadlock)
    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| "تعذر فتح أنبوب stdout لعملية Python.".to_string())?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| "تعذر فتح أنبوب stderr لعملية Python.".to_string())?;

    let stdout_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout_pipe.read_to_string(&mut buf);
        buf
    });
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr_pipe.read_to_string(&mut buf);
        buf
    });

    // مراقبة المهلة الزمنية بفاصل فحص خفيف
    let poll_interval = Duration::from_millis(20);
    let exit_status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started_at.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    let _ = stdout_handle.join();
                    let _ = stderr_handle.join();
                    return Err(format!(
                        "انتهت المهلة الزمنية لمحرك الذكاء الاصطناعي ({:?}) وتم إيقافه بأمان لمنع تعليق الواجهة.",
                        timeout
                    ));
                }
                std::thread::sleep(poll_interval);
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("خطأ أثناء مراقبة عملية Python: {}", e));
            }
        }
    };

    let duration_ms = started_at.elapsed().as_millis() as u64;
    let stdout = stdout_handle
        .join()
        .unwrap_or_default()
        .trim()
        .to_string();
    let stderr = stderr_handle
        .join()
        .unwrap_or_default()
        .trim()
        .to_string();

    if !exit_status.success() {
        return Err(format!(
            "توقف محرك الذكاء الاصطناعي برمز خروج {:?}: {}",
            exit_status.code(),
            if stderr.is_empty() { &stdout } else { &stderr }
        ));
    }

    let parsed: PythonAiPayload = serde_json::from_str(&stdout).map_err(|e| {
        format!(
            "تعذر قراءة مخرجات JSON من سكربت Python: {} | stdout: {}",
            e, stdout
        )
    })?;

    Ok(AiEngineRunResult {
        success: parsed.success,
        task: parsed.task,
        insights_count: parsed.insights_count,
        summary: parsed.summary,
        recommendations: parsed.recommendations,
        exit_code: exit_status.code(),
        duration_ms,
        python_bin_used: python_bin.to_string(),
        script_path_used: script_path_str,
        stderr,
    })
}

/// قراءة إعدادات البيئة وتمريرها إلى run_python_blocking (أو تشغيل الثنائي المدمج إن وُجد)
pub fn execute_ai_script_blocking_with_resource_dir(
    req: RunAiEngineRequest,
    resource_dir: Option<&Path>,
) -> Result<AiEngineRunResult, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL")
        .map_err(|_| "متغير DATABASE_URL غير مضبوط في البيئة.".to_string())?;

    let task_name = req
        .task
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("full_analysis")
        .to_string();

    let timeout_secs = req.timeout_seconds.unwrap_or(45).clamp(1, 300);

    // على Windows أو في النسخة المحزّمة: استخدام tars-ai-engine.exe من resource_dir إن لم يُمرّر سكربت مخصص
    let has_custom_override = req
        .python_bin
        .as_deref()
        .map(|s| !s.trim().is_empty())
        .unwrap_or(false)
        || req
            .script_path
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);

    if !has_custom_override {
        if let Some(bundled_bin) = resolve_bundled_ai_binary(resource_dir) {
            let bundled_psql = resolve_bundled_psql_binary(resource_dir);
            return run_bundled_ai_binary_blocking(
                &bundled_bin,
                &task_name,
                &database_url,
                bundled_psql.as_deref(),
                Duration::from_secs(timeout_secs),
            );
        }
    }

    let python_bin = resolve_python_bin(req.python_bin.as_deref());
    let script_path = resolve_ai_script_path(req.script_path.as_deref())?;

    run_python_blocking(
        &python_bin,
        &script_path,
        &task_name,
        &database_url,
        Duration::from_secs(timeout_secs),
    )
}

/// تشغيل الملف التنفيذي المدمج (tars-ai-engine.exe / tars-ai-engine) مباشرة مع تمرير DATABASE_URL عبر env
pub fn run_bundled_ai_binary_blocking(
    binary_path: &Path,
    task_name: &str,
    database_url: &str,
    psql_path: Option<&Path>,
    timeout: Duration,
) -> Result<AiEngineRunResult, String> {
    if !binary_path.exists() {
        return Err(format!(
            "الملف التنفيذي لمحرك الذكاء الاصطناعي غير موجود في المسار: '{}'",
            binary_path.display()
        ));
    }

    let bin_str = binary_path.to_string_lossy().to_string();
    let started_at = Instant::now();

    let mut cmd = Command::new(binary_path);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000);
    }
    if let Some(psql) = psql_path {
        cmd.env("TARS_PSQL_PATH", psql);
        if let Some(pg_bin_dir) = psql.parent() {
            cmd.env("PG_BIN_DIR", pg_bin_dir);
            let sep = if cfg!(windows) { ";" } else { ":" };
            let existing_path = env::var("PATH").unwrap_or_default();
            cmd.env("PATH", format!("{}{}{}", pg_bin_dir.display(), sep, existing_path));
        }
    }
    let mut child = cmd
        .arg("--task")
        .arg(task_name)
        .env("DATABASE_URL", database_url)
        .env("PYTHONUTF8", "1")
        .env("PYTHONIOENCODING", "utf-8")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("تعذر تشغيل محرك الذكاء الاصطناعي المدمج '{}': {}", bin_str, e))?;

    let mut stdout_pipe = child
        .stdout
        .take()
        .ok_or_else(|| "تعذر فتح قناة stdout لمحرك الذكاء الاصطناعي المدمج".to_string())?;
    let mut stderr_pipe = child
        .stderr
        .take()
        .ok_or_else(|| "تعذر فتح قناة stderr لمحرك الذكاء الاصطناعي المدمج".to_string())?;

    let stdout_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stdout_pipe.read_to_string(&mut buf);
        buf
    });
    let stderr_handle = std::thread::spawn(move || {
        let mut buf = String::new();
        let _ = stderr_pipe.read_to_string(&mut buf);
        buf
    });

    let exit_status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started_at.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "انتهت المهلة الزمنية ({} ثانية) أثناء تشغيل محرك الذكاء الاصطناعي المدمج.",
                        timeout.as_secs()
                    ));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("فشل مراقبة عملية محرك الذكاء الاصطناعي المدمج: {}", e));
            }
        }
    };

    let duration_ms = started_at.elapsed().as_millis() as u64;
    let stdout = stdout_handle.join().unwrap_or_default();
    let stderr = stderr_handle.join().unwrap_or_default();

    if !exit_status.success() {
        return Err(format!(
            "فشل تنفيذ محرك الذكاء الاصطناعي المدمج (رمز الخروج {:?}): {}",
            exit_status.code(),
            stderr.trim()
        ));
    }

    let parsed: PythonAiPayload = serde_json::from_str(stdout.trim()).map_err(|e| {
        format!(
            "تعذر قراءة مخرجات JSON من محرك الذكاء الاصطناعي المدمج: {} | stdout: {}",
            e, stdout
        )
    })?;

    Ok(AiEngineRunResult {
        success: parsed.success,
        task: parsed.task,
        insights_count: parsed.insights_count,
        summary: parsed.summary,
        recommendations: parsed.recommendations,
        exit_code: exit_status.code(),
        duration_ms,
        python_bin_used: bin_str.clone(),
        script_path_used: bin_str,
        stderr,
    })
}

/// قراءة إعدادات البيئة وتمريرها إلى run_python_blocking
pub fn execute_ai_script_blocking(req: RunAiEngineRequest) -> Result<AiEngineRunResult, String> {
    execute_ai_script_blocking_with_resource_dir(req, None)
}

/// دالة async غير حاجبة تستدعي execute_ai_script_blocking_with_resource_dir داخل tokio::task::spawn_blocking
pub async fn run_ai_engine_with_resource_dir_async(
    request: Option<RunAiEngineRequest>,
    resource_dir: Option<PathBuf>,
) -> Result<AiEngineRunResult, String> {
    let req = request.unwrap_or(RunAiEngineRequest {
        task: Some("full_analysis".to_string()),
        python_bin: None,
        script_path: None,
        timeout_seconds: Some(45),
    });

    tokio::task::spawn_blocking(move || {
        execute_ai_script_blocking_with_resource_dir(req, resource_dir.as_deref())
    })
    .await
    .map_err(|e| format!("خطأ في خيط تنفيذ محرك الذكاء الاصطناعي: {}", e))?
}

/// دالة async غير حاجبة تستدعي execute_ai_script_blocking داخل tokio::task::spawn_blocking
pub async fn run_ai_engine_async(
    request: Option<RunAiEngineRequest>,
) -> Result<AiEngineRunResult, String> {
    run_ai_engine_with_resource_dir_async(request, None).await
}

// ==========================================
// اختبارات الوحدة المباشرة لدالة run_python_blocking على Fedora
// ==========================================
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::Builder;

    fn write_temp_python_script(code: &str) -> tempfile::NamedTempFile {
        let mut tmp = Builder::new()
            .prefix("tars_ai_test_")
            .suffix(".py")
            .tempfile()
            .expect("تعذر إنشاء ملف سكربت مؤقت للاختبار");
        tmp.write_all(code.as_bytes())
            .expect("تعذر كتابة محتوى السكربت المؤقت");
        tmp.flush().expect("تعذر تفريغ السكربت المؤقت للقرص");
        tmp
    }

    #[test]
    fn test_run_python_blocking_success() {
        let script = write_temp_python_script(
            r#"import json, os, sys
# التأكد الأمني من أن DATABASE_URL وصَل عبر env ولم يُمرر في سطر الأوامر args
assert "DATABASE_URL" in os.environ, "DATABASE_URL missing from env"
assert all("postgresql://" not in arg for arg in sys.argv), "Credentials leaked in argv!"

payload = {
    "success": True,
    "task": "margin_audit",
    "insightsCount": 1,
    "summary": "تم رصد صنف واحد أقل من هامش 30%",
    "recommendations": [{"sku": "OIL-5W30", "targetMarginPercent": 30}]
}
print(json.dumps(payload, ensure_ascii=False))
"#,
        );

        let result = run_python_blocking(
            "python3",
            script.path(),
            "margin_audit",
            "postgresql://test_user:secret@localhost:5432/tars_pos_db",
            Duration::from_secs(5),
        )
        .expect("كان من المفترض أن ينجح السكربت المؤقت");

        assert!(result.success);
        assert_eq!(result.task, "margin_audit");
        assert_eq!(result.insights_count, 1);
        assert_eq!(result.exit_code, Some(0));
        assert_eq!(result.recommendations.len(), 1);
    }

    #[test]
    fn test_run_python_blocking_failure_captures_stderr() {
        let script = write_temp_python_script(
            r#"import sys
sys.stderr.write("خطأ تجريبي: تعذر قراءة جدول المنتجات\n")
sys.exit(2)
"#,
        );

        let err = run_python_blocking(
            "python3",
            script.path(),
            "full_analysis",
            "postgresql://localhost/tars_pos_db",
            Duration::from_secs(5),
        )
        .expect_err("كان من المفترض أن يفشل السكربت برمز خروج غير صفري");

        assert!(
            err.contains("تعذر قراءة جدول المنتجات"),
            "الخطأ الفعلي: {}",
            err
        );
        assert!(err.contains("Some(2)"), "الخطأ الفعلي: {}", err);
    }

    #[test]
    fn test_run_python_blocking_timeout_kills_process() {
        let script = write_temp_python_script(
            r#"import time
time.sleep(10)
print('{"success": true, "task": "full_analysis", "insightsCount": 0, "summary": "late", "recommendations": []}')
"#,
        );

        let started = Instant::now();
        let err = run_python_blocking(
            "python3",
            script.path(),
            "full_analysis",
            "postgresql://localhost/tars_pos_db",
            Duration::from_millis(250),
        )
        .expect_err("كان من المفترض أن يتوقف السكربت بسبب تجاوز المهلة الزمنية");

        assert!(
            started.elapsed() < Duration::from_secs(3),
            "استغرق قتل العملية وقتاً أطول من اللازم!"
        );
        assert!(
            err.contains("انتهت المهلة الزمنية"),
            "رسالة الخطأ الفعلية: {}",
            err
        );
    }

    #[test]
    fn test_run_python_blocking_missing_script_file() {
        let non_existent = Path::new("/tmp/tars_pos_definitely_missing_script_99999.py");

        let err = run_python_blocking(
            "python3",
            non_existent,
            "reorder_forecast",
            "postgresql://localhost/tars_pos_db",
            Duration::from_secs(5),
        )
        .expect_err("كان من المفترض أن يعيد خطأ لعدم وجود ملف السكربت");

        assert!(
            err.contains("غير موجود"),
            "رسالة الخطأ الفعلية: {}",
            err
        );
    }
}
