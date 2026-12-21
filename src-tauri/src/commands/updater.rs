use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub update_available: bool,
    pub latest_version: Option<String>,
    pub date: Option<String>,
    pub notes: Option<String>,
    pub repo_url: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitUpdateItem {
    pub hash: String,
    pub message: String,
    pub date: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitUpdateSummary {
    pub status: String,
    pub update_available: bool,
    pub pending_count: usize,
    pub latest_ref: Option<String>,
    pub branch: String,
    pub summary: String,
    pub commits: Vec<GitCommitUpdateItem>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressPayload {
    pub stage: String, // "checking" | "downloading" | "installing" | "completed"
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: f64,
}

pub const GITHUB_RELEASES_REPO: &str = "TeamSoftWare-Developers-Organization/Tars-Pos";

pub fn format_updater_error(raw: &str) -> String {
    let lower = raw.to_lowercase();
    if lower.contains("pubkey") || lower.contains("minisign") || lower.contains("signature") {
        return format!(
            "فشل التحقق من التوقيع الرقمي للتحديث (تأكد من ضبط pubkey الصحيح في tauri.conf.json وتوقيع الإصدار). التفاصيل: {}",
            raw
        );
    }
    if lower.contains("404") || lower.contains("not found") || lower.contains("latest.json") {
        return format!(
            "لا يوجد إصدار منشور حالياً أو ملف latest.json غير متوفر على GitHub Releases للمستودع {}.",
            GITHUB_RELEASES_REPO
        );
    }
    if lower.contains("dns")
        || lower.contains("connect")
        || lower.contains("timeout")
        || lower.contains("network")
    {
        return "تعذر الاتصال بخادم GitHub Releases. يرجى التحقق من اتصال الإنترنت والمحاولة مرة أخرى."
            .to_string();
    }
    if lower.contains("access is denied") || lower.contains("permission") || lower.contains("os error 5") {
        return "فشل التثبيت بسبب نقص صلاحيات الكتابة في Windows. يرجى تشغيل التطبيق كمسؤول (Run as Administrator)."
            .to_string();
    }
    format!("حدث خطأ أثناء فحص أو تثبيت التحديث: {}", raw)
}

#[cfg(feature = "desktop")]
pub async fn check_for_updates_impl(app: &tauri::AppHandle) -> Result<UpdateCheckResult, String> {
    use tauri_plugin_updater::UpdaterExt;

    let current_version = app.package_info().version.to_string();
    let updater = app
        .updater()
        .map_err(|e| format_updater_error(&e.to_string()))?;

    let update_opt = updater
        .check()
        .await
        .map_err(|e| format_updater_error(&e.to_string()))?;

    if let Some(update) = update_opt {
        Ok(UpdateCheckResult {
            current_version,
            update_available: true,
            latest_version: Some(update.version.clone()),
            date: update.date.map(|d| d.to_string()),
            notes: update.body.clone(),
            repo_url: format!("https://github.com/{}/releases", GITHUB_RELEASES_REPO),
        })
    } else {
        Ok(UpdateCheckResult {
            current_version,
            update_available: false,
            latest_version: None,
            date: None,
            notes: None,
            repo_url: format!("https://github.com/{}/releases", GITHUB_RELEASES_REPO),
        })
    }
}

#[cfg(feature = "desktop")]
pub async fn download_and_install_update_impl(
    app: &tauri::AppHandle,
    auto_restart: bool,
) -> Result<String, String> {
    use std::sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    };
    use tauri::Emitter;
    use tauri_plugin_updater::UpdaterExt;

    let updater = app
        .updater()
        .map_err(|e| format_updater_error(&e.to_string()))?;

    let update = updater
        .check()
        .await
        .map_err(|e| format_updater_error(&e.to_string()))?
        .ok_or_else(|| "لا يوجد تحديث متاح حالياً؛ أنت تستخدم أحدث إصدار.".to_string())?;

    let new_version = update.version.clone();
    let downloaded = Arc::new(AtomicU64::new(0));
    let downloaded_for_cb = Arc::clone(&downloaded);
    let app_for_dl = app.clone();
    let app_for_install = app.clone();

    update
        .download_and_install(
            move |chunk_length, content_length| {
                let total_dl =
                    downloaded_for_cb.fetch_add(chunk_length as u64, Ordering::Relaxed)
                        + chunk_length as u64;
                let percent = match content_length {
                    Some(total) if total > 0 => ((total_dl as f64 / total as f64) * 100.0).min(100.0),
                    _ => 0.0,
                };
                let _ = app_for_dl.emit(
                    "updater://progress",
                    UpdateProgressPayload {
                        stage: "downloading".to_string(),
                        downloaded_bytes: total_dl,
                        total_bytes: content_length,
                        percent,
                    },
                );
            },
            move || {
                let _ = app_for_install.emit(
                    "updater://progress",
                    UpdateProgressPayload {
                        stage: "installing".to_string(),
                        downloaded_bytes: 0,
                        total_bytes: None,
                        percent: 100.0,
                    },
                );

                // إيقاف خادم PostgreSQL المدمج تلقائياً قبل بدء مثبت التحديث لمنع قفل ملفات مثل icudt77.dll على Windows
                use tauri::Manager;
                if let Some(state) = app_for_install.try_state::<crate::embedded_pg::PgRuntimeState>() {
                    if let Ok(cfg) = state.config.lock().map(|g| g.clone()) {
                        let _ = crate::embedded_pg::stop_embedded_postgres(&cfg);
                    }
                }
                #[cfg(target_os = "windows")]
                {
                    use std::os::windows::process::CommandExt;
                    const CREATE_NO_WINDOW: u32 = 0x08000000;
                    let _ = std::process::Command::new("taskkill")
                        .args(["/F", "/IM", "postgres.exe"])
                        .creation_flags(CREATE_NO_WINDOW)
                        .output();
                    std::thread::sleep(std::time::Duration::from_millis(600));
                }
            },
        )
        .await
        .map_err(|e| format_updater_error(&e.to_string()))?;

    let _ = app.emit(
        "updater://progress",
        UpdateProgressPayload {
            stage: "completed".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: 100.0,
        },
    );

    if auto_restart {
        app.restart();
    }

    Ok(format!(
        "تم تحميل وتثبيت الإصدار {} بنجاح. أعد تشغيل التطبيق لتطبيق التحديث.",
        new_version
    ))
}

#[cfg(not(feature = "desktop"))]
pub async fn check_for_updates_stub() -> Result<UpdateCheckResult, String> {
    Ok(UpdateCheckResult {
        current_version: env!("CARGO_PKG_VERSION").to_string(),
        update_available: false,
        latest_version: None,
        date: None,
        notes: None,
        repo_url: format!("https://github.com/{}/releases", GITHUB_RELEASES_REPO),
    })
}

fn run_git_command(args: &[&str]) -> Result<String, String> {
    let mut cmd = std::process::Command::new("git");
    cmd.args(args);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("تعذر تنفيذ git: {}", e))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "فشل تنفيذ أمر git".to_string()
        } else {
            stderr
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).trim().to_string())
}

pub fn parse_semver_key(raw: &str) -> Option<(u64, u64, u64, bool)> {
    let trimmed = raw.trim().trim_start_matches(['v', 'V']);
    let (core, is_stable) = match trimmed.split_once('-') {
        Some((c, _pre)) => (c, false),
        None => (trimmed, true),
    };
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch, is_stable))
}

pub fn pick_highest_semver_tag<'a, I>(tags: I) -> Option<String>
where
    I: IntoIterator<Item = &'a str>,
{
    tags.into_iter()
        .filter_map(|t| {
            let trimmed = t.trim();
            parse_semver_key(trimmed).map(|key| (key, trimmed.to_string()))
        })
        .max_by(|(a_key, _), (b_key, _)| a_key.cmp(b_key))
        .map(|(_, tag)| tag)
}

pub async fn check_git_updates_impl() -> Result<GitUpdateSummary, String> {
    // سحب بيانات المستودع والوسوم البعيدة دون دمج (بدون git pull) لتفادي الكاش القديم للوسوم
    let _ = run_git_command(&["fetch", "origin", "--tags", "--force"]);

    let log_output = run_git_command(&["log", "--pretty=format:%h|%s|%ci", "HEAD..origin/main"])
        .unwrap_or_default();

    let mut commits = Vec::new();
    for line in log_output.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let parts: Vec<&str> = trimmed.splitn(3, '|').collect();
        commits.push(GitCommitUpdateItem {
            hash: parts.first().copied().unwrap_or("").to_string(),
            message: parts.get(1).copied().unwrap_or("").to_string(),
            date: parts.get(2).copied().unwrap_or("").to_string(),
        });
    }

    let tags_output = run_git_command(&["tag", "-l"]).unwrap_or_default();
    let latest_ref = pick_highest_semver_tag(tags_output.lines())
        .or_else(|| commits.first().map(|c| c.hash.clone()));

    let pending_count = commits.len();
    let update_available = pending_count > 0;
    let status = if update_available {
        "متاح للتحديث".to_string()
    } else {
        "محدّث".to_string()
    };

    let summary = if update_available {
        commits
            .iter()
            .map(|c| format!("• [{}] {}", c.hash, c.message))
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        "لا توجد تحديثات معلّقة على الفرع البعيد origin/main.".to_string()
    };

    Ok(GitUpdateSummary {
        status,
        update_available,
        pending_count,
        latest_ref,
        branch: "origin/main".to_string(),
        summary,
        commits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_picks_numeric_highest_over_lexicographical() {
        let tags = vec!["v1.0.9", "v1.0.23", "v1.0.24", "v1.0.25-rc.1", "v1.0.25"];
        assert_eq!(
            pick_highest_semver_tag(tags),
            Some("v1.0.25".to_string())
        );
    }
}
