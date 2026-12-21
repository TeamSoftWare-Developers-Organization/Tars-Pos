use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::PathBuf;
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
#[cfg(target_os = "windows")]
use std::process::Command;

#[cfg(target_os = "windows")]
fn new_hidden_command(program: &str) -> Command {
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut cmd = Command::new(program);
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd
}

// المفاتيح العامة المعتمدة للتحقق من التراخيص (المفتاح الرئيسي + مفتاح متوافق مع إصدارات أيوب)
const PRIMARY_PUBLIC_KEY_B64: &str = "pP5p2cZ0b8qQN23dSxIfXAkvpNnjtUOI0u/i/Bp6sn0=";
const EMBEDDED_PUBLIC_KEY_B64: &str = "o/50m5daKtnZwU5Qta4/h7xJb7qsdNdahfzB/isfTxA=";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LicensePayload {
    pub hardware_id: String,
    pub customer_name: String,
    pub edition: String, // مثال: "PRO-OFFLINE"
    pub expires_at_unix: Option<u64>, // None = ترخيص دائم
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SignedLicenseFile {
    pub payload: LicensePayload,
    pub signature_b64: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct LicenseCheckStatus {
    pub is_valid: bool,
    pub hardware_id: String,
    pub customer_name: Option<String>,
    pub message: String,
}

/// قراءة معرّفات عتاد الجهاز على Windows أو Linux لبناء بصمة ثابتة
fn collect_raw_machine_identifiers() -> String {
    let mut parts: Vec<String> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        // 1. قراءة MachineGuid من سجل Windows
        if let Ok(out) = new_hidden_command("reg")
            .args([
                "query",
                r"HKLM\SOFTWARE\Microsoft\Cryptography",
                "/v",
                "MachineGuid",
            ])
            .output()
        {
            if out.status.success() {
                parts.push(String::from_utf8_lossy(&out.stdout).trim().to_string());
            }
        }

        // 2. الرقم التسلسلي للوحة الأم عبر PowerShell CIM
        if let Ok(out) = new_hidden_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "(Get-CimInstance Win32_BaseBoard).SerialNumber",
            ])
            .output()
        {
            if out.status.success() {
                parts.push(String::from_utf8_lossy(&out.stdout).trim().to_string());
            }
        }

        // 3. معرّف المعالج
        if let Ok(out) = new_hidden_command("powershell")
            .args([
                "-NoProfile",
                "-Command",
                "(Get-CimInstance Win32_Processor).ProcessorId",
            ])
            .output()
        {
            if out.status.success() {
                parts.push(String::from_utf8_lossy(&out.stdout).trim().to_string());
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Ok(mid) = fs::read_to_string("/etc/machine-id") {
            parts.push(mid.trim().to_string());
        }
    }

    if parts.is_empty() {
        parts.push(std::env::var("COMPUTERNAME").unwrap_or_else(|_| "UNKNOWN_HOST".into()));
    }

    parts.join("|")
}

/// توليد بصمة جهاز مختصرة وسهلة الإرسال مثل: TARS-4F8A-19C2-E07B
pub fn compute_hardware_id() -> String {
    let raw = collect_raw_machine_identifiers();
    let mut hasher = Sha256::new();
    hasher.update(b"TARS_POS_HW_SALT_V1:");
    hasher.update(raw.as_bytes());
    let digest = hex::encode_upper(hasher.finalize());
    format!(
        "TARS-{}-{}-{}",
        &digest[0..4],
        &digest[4..8],
        &digest[8..12]
    )
}

fn default_license_path() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            if !local_app_data.trim().is_empty() {
                return PathBuf::from(local_app_data).join("TarsPOS").join("tars.lic");
            }
        }
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            if !user_profile.trim().is_empty() {
                return PathBuf::from(user_profile)
                    .join("AppData")
                    .join("Local")
                    .join("TarsPOS")
                    .join("tars.lic");
            }
        }
    }
    let base = std::env::var("LOCALAPPDATA")
        .or_else(|_| std::env::var("XDG_DATA_HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."));
    base.join("TarsPOS").join("tars.lic")
}

/// التحقق من محتوى الترخيص باستخدام مفتاح عام محدد وبصمة جهاز محددة (قابلة للاختبار المباشر)
pub fn verify_license_content_with_key(
    raw_json: &str,
    public_key_b64: &str,
    current_hw: &str,
) -> LicenseCheckStatus {
    let parsed: SignedLicenseFile = match serde_json::from_str(raw_json) {
        Ok(v) => v,
        Err(_) => {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: None,
                message: "ملف الترخيص تالف أو غير صالح.".to_string(),
            };
        }
    };

    let pub_bytes = match B64.decode(public_key_b64.trim()) {
        Ok(b) if b.len() == 32 => {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&b);
            arr
        }
        _ => {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: None,
                message: "خطأ في تهيئة المفتاح العام للنظام.".to_string(),
            };
        }
    };

    let verifying_key = match VerifyingKey::from_bytes(&pub_bytes) {
        Ok(k) => k,
        Err(_) => {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: None,
                message: "المفتاح العام للترخيص غير صالح.".to_string(),
            };
        }
    };

    let sig_bytes = match B64.decode(parsed.signature_b64.trim()) {
        Ok(b) if b.len() == 64 => {
            let mut arr = [0u8; 64];
            arr.copy_from_slice(&b);
            arr
        }
        _ => {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: None,
                message: "توقيع الترخيص غير صالح.".to_string(),
            };
        }
    };

    let signature = Signature::from_bytes(&sig_bytes);
    let canonical_payload = match serde_json::to_vec(&parsed.payload) {
        Ok(v) => v,
        Err(_) => {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: None,
                message: "تعذر قراءة بيانات الترخيص.".to_string(),
            };
        }
    };

    if verifying_key.verify(&canonical_payload, &signature).is_err() {
        return LicenseCheckStatus {
            is_valid: false,
            hardware_id: current_hw.to_string(),
            customer_name: None,
            message: "تم رفض الترخيص: التوقيع الرقمي مزوّر أو معدّل.".to_string(),
        };
    }

    // التحقق من مطابقة بصمة الجهاز
    if parsed.payload.hardware_id.trim() != current_hw {
        return LicenseCheckStatus {
            is_valid: false,
            hardware_id: current_hw.to_string(),
            customer_name: Some(parsed.payload.customer_name),
            message: "هذا الترخيص مخصص لجهاز آخر ولا يمكن تشغيل النسخة على هذا الجهاز.".to_string(),
        };
    }

    // التحقق من تاريخ الصلاحية إن وجد
    if let Some(exp) = parsed.payload.expires_at_unix {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        if now > exp {
            return LicenseCheckStatus {
                is_valid: false,
                hardware_id: current_hw.to_string(),
                customer_name: Some(parsed.payload.customer_name),
                message: "انتهت صلاحية ترخيص هذه النسخة.".to_string(),
            };
        }
    }

    LicenseCheckStatus {
        is_valid: true,
        hardware_id: current_hw.to_string(),
        customer_name: Some(parsed.payload.customer_name),
        message: "النسخة مفعّلة ومرتبطة بهذا الجهاز.".to_string(),
    }
}

pub fn verify_license_content_with_public_key(
    raw_json: &str,
    public_key_b64: &str,
) -> LicenseCheckStatus {
    let current_hw = compute_hardware_id();
    verify_license_content_with_key(raw_json, public_key_b64, &current_hw)
}

pub fn verify_license_content(raw_json: &str) -> LicenseCheckStatus {
    let primary = verify_license_content_with_public_key(raw_json, PRIMARY_PUBLIC_KEY_B64);
    if primary.is_valid {
        return primary;
    }
    let secondary = verify_license_content_with_public_key(raw_json, EMBEDDED_PUBLIC_KEY_B64);
    if secondary.is_valid {
        return secondary;
    }
    primary
}

/// تتحقق من صلاحية الترخيص المرتبط ببصمة الجهاز قبل تنفيذ الأوامر الحساسة
pub fn require_valid_license() -> Result<(), String> {
    let status = check_app_license();
    if status.is_valid {
        Ok(())
    } else {
        Err(format!("تم حظر العملية لعدم صحة الترخيص: {}", status.message))
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn check_app_license() -> LicenseCheckStatus {
    let path = default_license_path();
    let current_hw = compute_hardware_id();

    if let Ok(content) = fs::read_to_string(&path) {
        return verify_license_content(&content);
    }

    // ترحيل تلقائي من المسارات القديمة (مجلد التشغيل/التثبيت) إلى %LOCALAPPDATA%\TarsPOS\tars.lic
    let mut legacy_candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            legacy_candidates.push(exe_dir.join("tars.lic"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        legacy_candidates.push(cwd.join("tars.lic"));
    }

    for legacy in legacy_candidates {
        if legacy != path {
            if let Ok(content) = fs::read_to_string(&legacy) {
                let status = verify_license_content(&content);
                if status.is_valid {
                    if let Some(parent) = path.parent() {
                        let _ = fs::create_dir_all(parent);
                    }
                    let _ = fs::write(&path, content.trim());
                }
                return status;
            }
        }
    }

    LicenseCheckStatus {
        is_valid: false,
        hardware_id: current_hw,
        customer_name: None,
        message: "النظام غير مفعّل على هذا الجهاز. أرسل رمز الجهاز للمزود للحصول على مفتاح التفعيل.".to_string(),
    }
}

#[cfg_attr(feature = "desktop", tauri::command)]
pub fn activate_app_license(license_json: String) -> Result<LicenseCheckStatus, String> {
    let status = verify_license_content(&license_json);
    if !status.is_valid {
        return Err(status.message);
    }

    let path = default_license_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|e| format!("تعذر إنشاء مجلد الترخيص: {e}"))?;
    }
    fs::write(&path, license_json.trim())
        .map_err(|e| format!("تعذر حفظ ملف الترخيص: {e}"))?;

    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    fn make_test_keypair() -> (SigningKey, String) {
        let seed: [u8; 32] = [42u8; 32];
        let signing_key = SigningKey::from_bytes(&seed);
        let pub_b64 = B64.encode(signing_key.verifying_key().to_bytes());
        (signing_key, pub_b64)
    }

    #[test]
    fn test_hardware_id_format() {
        let hw = compute_hardware_id();
        assert!(hw.starts_with("TARS-"));
        assert_eq!(hw.len(), 19); // TARS-XXXX-XXXX-XXXX
    }

    #[test]
    fn test_valid_signed_license_accepted() {
        let (sk, pub_b64) = make_test_keypair();
        let hw = "TARS-A1B2-C3D4-E5F6";
        let payload = LicensePayload {
            hardware_id: hw.to_string(),
            customer_name: "ورشة النور لقطع الغيار".to_string(),
            edition: "PRO-OFFLINE".to_string(),
            expires_at_unix: None,
        };
        let msg = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&msg);
        let file = SignedLicenseFile {
            payload,
            signature_b64: B64.encode(sig.to_bytes()),
        };
        let json = serde_json::to_string(&file).unwrap();

        let status = verify_license_content_with_key(&json, &pub_b64, hw);
        assert!(status.is_valid);
        assert_eq!(
            status.customer_name.as_deref(),
            Some("ورشة النور لقطع الغيار")
        );
    }

    #[test]
    fn test_tampered_and_wrong_hardware_rejected() {
        let (sk, pub_b64) = make_test_keypair();
        let hw = "TARS-A1B2-C3D4-E5F6";
        let payload = LicensePayload {
            hardware_id: hw.to_string(),
            customer_name: "عميل أصلي".to_string(),
            edition: "PRO-OFFLINE".to_string(),
            expires_at_unix: None,
        };
        let msg = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&msg);
        let file = SignedLicenseFile {
            payload,
            signature_b64: B64.encode(sig.to_bytes()),
        };
        let json = serde_json::to_string(&file).unwrap();

        // 1. جهاز آخر
        let wrong_hw = verify_license_content_with_key(&json, &pub_b64, "TARS-9999-8888-7777");
        assert!(!wrong_hw.is_valid);

        // 2. تعديل اسم العميل بعد التوقيع
        let tampered = json.replace("عميل أصلي", "عميل مزور");
        let tampered_res = verify_license_content_with_key(&tampered, &pub_b64, hw);
        assert!(!tampered_res.is_valid);
    }

    #[test]
    fn test_expired_license_rejected() {
        let (sk, pub_b64) = make_test_keypair();
        let hw = "TARS-A1B2-C3D4-E5F6";
        let payload = LicensePayload {
            hardware_id: hw.to_string(),
            customer_name: "عميل تجريبي".to_string(),
            edition: "PRO-OFFLINE".to_string(),
            expires_at_unix: Some(1_000_000_000), // تاريخ منتهٍ
        };
        let msg = serde_json::to_vec(&payload).unwrap();
        let sig = sk.sign(&msg);
        let file = SignedLicenseFile {
            payload,
            signature_b64: B64.encode(sig.to_bytes()),
        };
        let json = serde_json::to_string(&file).unwrap();

        let status = verify_license_content_with_key(&json, &pub_b64, hw);
        assert!(!status.is_valid);
    }

    #[test]
    fn verify_license_content_with_public_key_accepts_valid_signature_and_matching_hw() {
        let (signing_key, pub_b64) = make_test_keypair();
        let payload = LicensePayload {
            hardware_id: compute_hardware_id(),
            customer_name: "فرع طرابلس — قطع الغيار".to_string(),
            edition: "PRO-OFFLINE".to_string(),
            expires_at_unix: None,
        };
        let msg = serde_json::to_vec(&payload).unwrap();
        let sig = signing_key.sign(&msg);
        let valid_lic_json = serde_json::to_string(&SignedLicenseFile {
            payload,
            signature_b64: B64.encode(sig.to_bytes()),
        })
        .unwrap();

        let status = verify_license_content_with_public_key(&valid_lic_json, &pub_b64);
        assert!(
            status.is_valid,
            "يجب قبول الترخيص الموقّع بمفتاح مطابق والمرتبط ببصمة الجهاز: {}",
            status.message
        );
        assert_eq!(
            status.customer_name.as_deref(),
            Some("فرع طرابلس — قطع الغيار")
        );
    }

    #[test]
    fn verify_license_content_with_public_key_rejects_tampered_signature() {
        let (signing_key, pub_b64) = make_test_keypair();
        let payload = LicensePayload {
            hardware_id: compute_hardware_id(),
            customer_name: "فرع سبها".to_string(),
            edition: "PRO-OFFLINE".to_string(),
            expires_at_unix: None,
        };
        let msg = serde_json::to_vec(&payload).unwrap();
        let sig = signing_key.sign(&msg);
        let mut sig_bytes = sig.to_bytes();
        sig_bytes[0] ^= 0x80;

        let tampered_json = serde_json::to_string(&SignedLicenseFile {
            payload,
            signature_b64: B64.encode(sig_bytes),
        })
        .unwrap();

        let status = verify_license_content_with_public_key(&tampered_json, &pub_b64);
        assert!(!status.is_valid);
        assert!(
            status.message.contains("التوقيع الرقمي"),
            "رسالة الخطأ غير متوقعة: {}",
            status.message
        );
    }

    #[test]
    fn require_valid_license_blocks_when_license_is_missing_or_invalid() {
        let result = require_valid_license();
        if !check_app_license().is_valid {
            let err = result.expect_err("يجب حظر العملية عند غياب أو بطلان الترخيص");
            assert!(
                err.contains("تم حظر العملية لعدم صحة الترخيص"),
                "رسالة الحظر غير متوقعة: {err}"
            );
        } else {
            assert!(result.is_ok());
        }
    }

    #[test]
    fn verify_issued_license_matches_embedded_public_key() {
        let json = r#"{"payload":{"hardware_id":"TARS-A2E6-2522-3519","customer_name":"Customer","edition":"PRO-OFFLINE","expires_at_unix":null},"signature_b64":"oVjPoeexwJB2gmqRoO2Uxj4Cn1b2En+r5izYuVqyLj0jbXUL86ksrL2ISm4q2cYgBiqzpRSz3CzSYsOtSstQCA=="}"#;
        let status = verify_license_content_with_key(
            json,
            EMBEDDED_PUBLIC_KEY_B64,
            "TARS-A2E6-2522-3519",
        );
        assert!(status.is_valid, "Expected valid license, got: {}", status.message);
        assert_eq!(status.customer_name.as_deref(), Some("Customer"));
    }
}
