use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use clap::{Parser, Subcommand};
use ed25519_dalek::{Signer, SigningKey};
use rand_core::OsRng;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// يجب أن يطابق هذا الهيكل نظيره في src-tauri/src/licensing.rs تماماً
#[derive(Debug, Clone, Serialize, Deserialize)]
struct LicensePayload {
    hardware_id: String,
    customer_name: String,
    edition: String,
    expires_at_unix: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SignedLicenseFile {
    payload: LicensePayload,
    signature_b64: String,
}

#[derive(Parser, Debug)]
#[command(
    name = "license-keygen",
    version,
    about = "أداة توليد مفاتيح Ed25519 وتوقيع تراخيص Tars POS المرتبطة ببصمة الجهاز"
)]
struct Cli {
    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand, Debug)]
enum Commands {
    /// توليد زوج مفاتيح جديد (Ed25519): مفتاح خاص سري + مفتاح عام للتضمين في التطبيق
    GenerateKeys,

    /// إصدار وتوقيع ملف ترخيص لعميل بناءً على رمز جهازه (Hardware ID)
    Issue {
        /// رمز الجهاز المستخرج من شاشة التفعيل (مثال: TARS-8F3A-91C4-7B2E)
        #[arg(long)]
        hardware_id: String,

        /// اسم العميل أو المتجر
        #[arg(long)]
        customer: String,

        /// فئة النسخة
        #[arg(long, default_value = "PRO-OFFLINE")]
        edition: String,

        /// مدة الصلاحية بالأيام (اتركه فارغاً لترخيص دائم مدى الحياة)
        #[arg(long)]
        days: Option<u64>,

        /// مسار حفظ ملف الترخيص الناتج (.lic)
        #[arg(long)]
        output: PathBuf,

        /// المفتاح الخاص بصيغة Base64 (يُقرأ تلقائياً من متغير البيئة TARS_PRIVATE_KEY_B64)
        #[arg(long, env = "TARS_PRIVATE_KEY_B64")]
        private_key_b64: String,
    },
}

fn parse_signing_key(private_key_b64: &str) -> Result<SigningKey, String> {
    let raw = B64
        .decode(private_key_b64.trim())
        .map_err(|_| "فشل فك ترميز Base64 للمفتاح الخاص.".to_string())?;

    if raw.len() != 32 {
        return Err(format!(
            "طول المفتاح الخاص غير صحيح: المتوقع 32 بايت، الفعلي {} بايت.",
            raw.len()
        ));
    }

    let mut key_bytes = [0u8; 32];
    key_bytes.copy_from_slice(&raw);
    Ok(SigningKey::from_bytes(&key_bytes))
}

fn validate_hardware_id(hw_id: &str) -> Result<String, String> {
    let normalized = hw_id.trim().to_uppercase();
    if !normalized.starts_with("TARS-") || normalized.len() != 19 {
        return Err(format!(
            "صيغة رمز الجهاز غير صحيحة ('{normalized}'). الصيغة المتوقعة: TARS-XXXX-XXXX-XXXX"
        ));
    }
    Ok(normalized)
}

fn compute_expiry_timestamp(days: Option<u64>, now_unix_secs: u64) -> Option<u64> {
    days.map(|d| now_unix_secs.saturating_add(d.saturating_mul(86_400)))
}

fn build_signed_license(
    signing_key: &SigningKey,
    hardware_id: &str,
    customer: &str,
    edition: &str,
    days: Option<u64>,
    now_unix_secs: u64,
) -> Result<SignedLicenseFile, String> {
    let hw_id = validate_hardware_id(hardware_id)?;
    let trimmed_customer = customer.trim();
    if trimmed_customer.is_empty() {
        return Err("اسم العميل أو المتجر لا يمكن أن يكون فارغاً.".to_string());
    }

    let payload = LicensePayload {
        hardware_id: hw_id,
        customer_name: trimmed_customer.to_string(),
        edition: edition.trim().to_string(),
        expires_at_unix: compute_expiry_timestamp(days, now_unix_secs),
    };

    let canonical_payload = serde_json::to_vec(&payload)
        .map_err(|e| format!("فشل تسلسل حمولة الترخيص: {e}"))?;
    let signature = signing_key.sign(&canonical_payload);

    Ok(SignedLicenseFile {
        payload,
        signature_b64: B64.encode(signature.to_bytes()),
    })
}

fn write_signed_license_file(
    output: &Path,
    signed_license: &SignedLicenseFile,
) -> Result<(), String> {
    let json_out = serde_json::to_string_pretty(signed_license)
        .map_err(|e| format!("فشل تنسيق ملف الترخيص JSON: {e}"))?;

    if let Some(parent) = output.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("تعذر إنشاء مجلد الإخراج '{}': {e}", parent.display()))?;
        }
    }

    fs::write(output, &json_out)
        .map_err(|e| format!("تعذر كتابة ملف الترخيص '{}': {e}", output.display()))?;

    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cli = Cli::parse();

    match cli.command {
        Commands::GenerateKeys => {
            let mut csprng = OsRng;
            let signing_key = SigningKey::generate(&mut csprng);
            let verifying_key = signing_key.verifying_key();

            let private_b64 = B64.encode(signing_key.to_bytes());
            let public_b64 = B64.encode(verifying_key.to_bytes());

            println!("=== تم توليد زوج مفاتيح Ed25519 بنجاح ===\n");
            println!(
                "1) المفتاح الخاص (احفظه بسرية تامة في TARS_PRIVATE_KEY_B64 ولا ترفعه إلى Git):"
            );
            println!("{private_b64}\n");
            println!(
                "2) المفتاح العام (ضعه في EMBEDDED_PUBLIC_KEY_B64 داخل src-tauri/src/licensing.rs):"
            );
            println!("{public_b64}");
        }

        Commands::Issue {
            hardware_id,
            customer,
            edition,
            days,
            output,
            private_key_b64,
        } => {
            let signing_key = parse_signing_key(&private_key_b64)?;
            let now_secs = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
            let signed_license = build_signed_license(
                &signing_key,
                &hardware_id,
                &customer,
                &edition,
                days,
                now_secs,
            )
            .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidInput, e))?;

            write_signed_license_file(&output, &signed_license)
                .map_err(std::io::Error::other)?;

            println!(
                "تم إصدار ملف الترخيص الموقّع بنجاح في: {}",
                output.display()
            );
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signature, Verifier, VerifyingKey};

    fn temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tars_keygen_test_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("تعذر إنشاء مجلد الاختبار");
        dir
    }

    #[test]
    fn parse_signing_key_accepts_valid_32_byte_base64_and_rejects_invalid() {
        let mut csprng = OsRng;
        let original = SigningKey::generate(&mut csprng);
        let b64_with_spaces = format!("  {}  \n", B64.encode(original.to_bytes()));

        let parsed = parse_signing_key(&b64_with_spaces)
            .expect("يجب قبول مفتاح Ed25519 سليم بطول 32 بايت");
        assert_eq!(parsed.to_bytes(), original.to_bytes());

        let short_key = B64.encode([9u8; 16]);
        let short_err =
            parse_signing_key(&short_key).expect_err("يجب رفض مفتاح بطول أقل من 32 بايت");
        assert!(short_err.contains("32 بايت"));

        let bad_b64_err =
            parse_signing_key("not-valid-base64!!!").expect_err("يجب رفض Base64 التالف");
        assert!(bad_b64_err.contains("Base64"));
    }

    #[test]
    fn validate_hardware_id_normalizes_case_and_rejects_bad_formats() {
        let normalized = validate_hardware_id("  tars-8f3a-91c4-7b2e ")
            .expect("يجب قبول بصمة الجهاز وتوحيد أحرفها");
        assert_eq!(normalized, "TARS-8F3A-91C4-7B2E");

        assert!(validate_hardware_id("INVALID-1234").is_err());
        assert!(validate_hardware_id("TARS-SHORT").is_err());
        assert!(validate_hardware_id("").is_err());
    }

    #[test]
    fn build_and_write_signed_license_produces_verifiable_ed25519_file() {
        let mut csprng = OsRng;
        let signing_key = SigningKey::generate(&mut csprng);
        let verifying_key: VerifyingKey = signing_key.verifying_key();

        let dir = temp_dir("sign_file");
        let out_path = dir.join("nested").join("client_license.lic");

        let issued_at = 1_765_000_000_u64;
        let signed = build_signed_license(
            &signing_key,
            "tars-1a2b-3c4d-5e6f",
            "فرع طرابلس المركزي",
            "PRO-OFFLINE",
            Some(30),
            issued_at,
        )
        .expect("يجب نجاح بناء وتوقيع الترخيص");

        assert_eq!(signed.payload.hardware_id, "TARS-1A2B-3C4D-5E6F");
        assert_eq!(signed.payload.customer_name, "فرع طرابلس المركزي");
        assert_eq!(
            signed.payload.expires_at_unix,
            Some(issued_at + 30 * 86_400)
        );

        write_signed_license_file(&out_path, &signed).expect("يجب كتابة ملف الترخيص بنجاح");
        assert!(out_path.exists());

        let file_content = fs::read_to_string(&out_path).expect("تعذر قراءة ملف الترخيص المكتوب");
        let loaded: SignedLicenseFile =
            serde_json::from_str(&file_content).expect("تعذر تحليل JSON لملف الترخيص");

        let canonical = serde_json::to_vec(&loaded.payload).unwrap();
        let sig_raw = B64.decode(&loaded.signature_b64).unwrap();
        let sig_arr: [u8; 64] = sig_raw.try_into().unwrap();
        let signature = Signature::from_bytes(&sig_arr);

        assert!(
            verifying_key.verify(&canonical, &signature).is_ok(),
            "يجب أن يطابق توقيع Ed25519 الحمولة والمفتاح العام"
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
