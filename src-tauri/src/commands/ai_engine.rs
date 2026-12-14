use serde::{Deserialize, Serialize};
use std::env;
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

/// اختيار مفسّر Python المناسب تلقائياً: الممرر صراحةً -> venv المحلي -> python3
pub fn resolve_python_bin(custom_bin: Option<&str>) -> String {
    if let Some(bin) = custom_bin {
        let trimmed = bin.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }

    let venv_candidates = [
        "./ai-engine/.venv/bin/python",
        "../ai-engine/.venv/bin/python",
        "./.venv/bin/python",
    ];
    for candidate in venv_candidates {
        if Path::new(candidate).exists() {
            return candidate.to_string();
        }
    }

    "python3".to_string()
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

/// تنفيذ العملية المتزامنة مع مراقبة المهلة الزمنية (Timeout) دون تعليق واجهة Tauri
pub fn execute_ai_script_blocking(req: RunAiEngineRequest) -> Result<AiEngineRunResult, String> {
    let _ = dotenvy::dotenv();
    let database_url = env::var("DATABASE_URL")
        .map_err(|_| "متغير DATABASE_URL غير مضبوط في البيئة.".to_string())?;

    let python_bin = resolve_python_bin(req.python_bin.as_deref());
    let script_path = resolve_ai_script_path(req.script_path.as_deref())?;
    let script_path_str = script_path.to_string_lossy().to_string();
    let task_name = req
        .task
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("full_analysis")
        .to_string();

    let timeout_secs = req.timeout_seconds.unwrap_or(45).clamp(5, 300);
    let timeout = Duration::from_secs(timeout_secs);
    let started_at = Instant::now();

    // تمرير DATABASE_URL عبر متغير البيئة env فقط (وليس في args) لحمايته من الظهور في قائمة عمليات النظام
    let mut child = Command::new(&python_bin)
        .arg(&script_path)
        .arg("--task")
        .arg(&task_name)
        .env("DATABASE_URL", &database_url)
        .env("PYTHONUNBUFFERED", "1")
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| {
            format!(
                "فشل تشغيل مفسّر Python ('{}'): {}. تأكد من تثبيت Python أو صحة مسار venv.",
                python_bin, e
            )
        })?;

    // مراقبة المهلة الزمنية (Polling بفاصل قصير 50ms داخل spawn_blocking)
    let exit_status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {
                if started_at.elapsed() >= timeout {
                    let _ = child.kill();
                    let _ = child.wait();
                    return Err(format!(
                        "انتهت المهلة الزمنية لمحرك الذكاء الاصطناعي ({} ثانية) وتم إيقافه بأمان لمنع تعليق الواجهة.",
                        timeout_secs
                    ));
                }
                std::thread::sleep(Duration::from_millis(50));
            }
            Err(e) => {
                let _ = child.kill();
                return Err(format!("خطأ أثناء مراقبة عملية Python: {}", e));
            }
        }
    };

    let duration_ms = started_at.elapsed().as_millis() as u64;
    let output = child
        .wait_with_output()
        .map_err(|e| format!("تعذر قراءة مخرجات محرك Python: {}", e))?;

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();

    if !exit_status.success() {
        return Err(format!(
            "توقف محرك الذكاء الاصطناعي برمز خروج {:?}: {}",
            exit_status.code(),
            if stderr.is_empty() { &stdout } else { &stderr }
        ));
    }

    let parsed: PythonAiPayload = serde_json::from_str(&stdout).map_err(|e| {
        format!(
            "تعذر قراءة مخرجات JSON من سكربت main.py: {} | stdout: {}",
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
        python_bin_used: python_bin,
        script_path_used: script_path_str,
        stderr,
    })
}

/// دالة async غير حاجبة تستدعي execute_ai_script_blocking داخل tokio::task::spawn_blocking
pub async fn run_ai_engine_async(
    request: Option<RunAiEngineRequest>,
) -> Result<AiEngineRunResult, String> {
    let req = request.unwrap_or(RunAiEngineRequest {
        task: Some("full_analysis".to_string()),
        python_bin: None,
        script_path: None,
        timeout_seconds: Some(45),
    });

    tokio::task::spawn_blocking(move || execute_ai_script_blocking(req))
        .await
        .map_err(|e| format!("خطأ في خيط تنفيذ محرك الذكاء الاصطناعي: {}", e))?
}
