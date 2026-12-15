use aes_gcm::{
    aead::{Aead, KeyInit, OsRng},
    Aes256Gcm, Nonce,
};
use hkdf::Hkdf;
use rand_core::RngCore;
use sha2::Sha256;
use std::fs;
use std::path::Path;

// ترويسة ملف النسخة الاحتياطية المشفّرة:
// [4 bytes magic "TBE1"] + [16 bytes salt] + [12 bytes nonce] + [ciphertext + 16-byte GCM tag]
const MAGIC_HEADER: &[u8; 4] = b"TBE1";
const SALT_LEN: usize = 16;
const NONCE_LEN: usize = 12;
const APP_BACKUP_MASTER_SECRET: &[u8] = b"TARS_POS_OFFLINE_BACKUP_MASTER_KEY_V1";

fn derive_backup_aes256_key(hardware_id: &str, salt: &[u8]) -> Result<[u8; 32], String> {
    let hk = Hkdf::<Sha256>::new(Some(salt), APP_BACKUP_MASTER_SECRET);
    let mut okm = [0u8; 32];
    let info = format!("tars-pos-backup-aes-256-gcm|{}", hardware_id.trim());
    hk.expand(info.as_bytes(), &mut okm)
        .map_err(|_| "فشل اشتقاق مفتاح تشفير النسخة الاحتياطية.".to_string())?;
    Ok(okm)
}

/// يشفر ملف النسخة الاحتياطية (مثل .dump أو .sql) ويكتبه في `encrypted_output_path`
pub fn encrypt_backup_file(
    plain_input_path: &Path,
    encrypted_output_path: &Path,
    hardware_id: &str,
) -> Result<(), String> {
    let plaintext = fs::read(plain_input_path).map_err(|e| {
        format!(
            "تعذر قراءة ملف النسخة الاحتياطية '{}': {e}",
            plain_input_path.display()
        )
    })?;

    let mut salt = [0u8; SALT_LEN];
    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut salt);
    OsRng.fill_bytes(&mut nonce_bytes);

    let key_bytes = derive_backup_aes256_key(hardware_id, &salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key_bytes)
        .map_err(|_| "تعذر تهيئة مشفّر AES-256-GCM.".to_string())?;
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext.as_ref())
        .map_err(|_| "فشل تشفير بيانات النسخة الاحتياطية بـ AES-256-GCM.".to_string())?;

    let mut out_buf =
        Vec::with_capacity(MAGIC_HEADER.len() + SALT_LEN + NONCE_LEN + ciphertext.len());
    out_buf.extend_from_slice(MAGIC_HEADER);
    out_buf.extend_from_slice(&salt);
    out_buf.extend_from_slice(&nonce_bytes);
    out_buf.extend_from_slice(&ciphertext);

    if let Some(parent) = encrypted_output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("تعذر إنشاء مجلد النسخة المشفّرة: {e}"))?;
        }
    }

    fs::write(encrypted_output_path, &out_buf).map_err(|e| {
        format!(
            "تعذر حفظ ملف النسخة المشفّرة '{}': {e}",
            encrypted_output_path.display()
        )
    })?;

    Ok(())
}

/// يفك تشفير ملف نسخة احتياطية مشفّر بـ AES-256-GCM ويكتب الملف الأصلي في `plain_output_path`
pub fn decrypt_backup_file(
    encrypted_input_path: &Path,
    plain_output_path: &Path,
    hardware_id: &str,
) -> Result<(), String> {
    let raw = fs::read(encrypted_input_path).map_err(|e| {
        format!(
            "تعذر قراءة الملف المشفّر '{}': {e}",
            encrypted_input_path.display()
        )
    })?;

    let min_len = MAGIC_HEADER.len() + SALT_LEN + NONCE_LEN + 16; // +16 بايت وسم المصادقة GCM
    if raw.len() < min_len {
        return Err("ملف النسخة الاحتياطية المشفّرة تالف أو ناقص.".to_string());
    }

    if &raw[0..MAGIC_HEADER.len()] != MAGIC_HEADER {
        return Err("ترويسة ملف النسخة الاحتياطية المشفّرة غير صالحة.".to_string());
    }

    let salt_start = MAGIC_HEADER.len();
    let nonce_start = salt_start + SALT_LEN;
    let cipher_start = nonce_start + NONCE_LEN;

    let salt = &raw[salt_start..nonce_start];
    let nonce_bytes = &raw[nonce_start..cipher_start];
    let ciphertext = &raw[cipher_start..];

    let key_bytes = derive_backup_aes256_key(hardware_id, salt)?;
    let cipher = Aes256Gcm::new_from_slice(&key_bytes)
        .map_err(|_| "تعذر تهيئة مشفّر AES-256-GCM.".to_string())?;
    let nonce = Nonce::from_slice(nonce_bytes);

    let plaintext = cipher.decrypt(nonce, ciphertext).map_err(|_| {
        "فشل فك تشفير النسخة الاحتياطية: الملف معدّل، أو صادر عن جهاز آخر، أو مفتاح الجهاز غير مطابق."
            .to_string()
    })?;

    if let Some(parent) = plain_output_path.parent() {
        if !parent.as_os_str().is_empty() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("تعذر إنشاء مجلد الاستعادة المؤقت: {e}"))?;
        }
    }

    fs::write(plain_output_path, &plaintext)
        .map_err(|e| format!("تعذر كتابة ملف النسخة المفكوك تشفيرها: {e}"))?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn unique_temp_dir(test_name: &str) -> std::path::PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let dir = std::env::temp_dir().join(format!("tars_pos_crypto_test_{test_name}_{nanos}"));
        fs::create_dir_all(&dir).expect("تعذر إنشاء مجلد الاختبار المؤقت");
        dir
    }

    #[test]
    fn encrypt_and_decrypt_backup_roundtrip_succeeds_for_matching_hardware() {
        let dir = unique_temp_dir("roundtrip");
        let plain_in = dir.join("tars_pos.dump");
        let enc_file = dir.join("tars_pos.dump.tarsenc");
        let plain_out = dir.join("restored_tars_pos.dump");

        let sample_dump = b"PGDMP\x01\x00\x00CREATE TABLE sales_invoices (id serial PRIMARY KEY);\nINSERT INTO treasury_accounts VALUES (1, '1500.00');\n";
        fs::write(&plain_in, sample_dump).expect("تعذر كتابة ملف النسخة التجريبي");

        let hw_id = "TARS-A1B2-C3D4-E5F6";
        encrypt_backup_file(&plain_in, &enc_file, hw_id)
            .expect("يجب أن ينجح تشفير ملف النسخة الاحتياطية");
        assert!(enc_file.exists(), "يجب إنشاء الملف المشفّر");

        decrypt_backup_file(&enc_file, &plain_out, hw_id)
            .expect("يجب أن ينجح فك التشفير بنفس بصمة الجهاز");

        let restored = fs::read(&plain_out).expect("تعذر قراءة الملف المفكوك تشفيره");
        assert_eq!(restored, sample_dump);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn decrypt_fails_when_hardware_id_differs() {
        let dir = unique_temp_dir("hw_mismatch");
        let plain_in = dir.join("backup.sql");
        let enc_file = dir.join("backup.sql.tarsenc");
        let plain_out = dir.join("out.sql");

        fs::write(&plain_in, b"SELECT * FROM customers;").expect("تعذر كتابة ملف الاختبار");

        let device_a = "TARS-1111-2222-3333";
        let device_b = "TARS-9999-8888-7777";

        encrypt_backup_file(&plain_in, &enc_file, device_a).expect("فشل التشفير الأولي");

        let err = decrypt_backup_file(&enc_file, &plain_out, device_b)
            .expect_err("يجب رفض فك التشفير عند اختلاف بصمة الجهاز");

        assert!(
            !plain_out.exists(),
            "لا يجب كتابة ملف ناتج عند فشل فك التشفير"
        );
        assert!(
            err.contains("فشل فك تشفير النسخة الاحتياطية"),
            "رسالة الخطأ غير متوقعة: {err}"
        );

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn decrypt_fails_when_ciphertext_or_header_is_tampered() {
        let dir = unique_temp_dir("tamper");
        let plain_in = dir.join("backup.dump");
        let tampered_body = dir.join("tampered_body.tarsenc");
        let tampered_header = dir.join("tampered_header.tarsenc");
        let out_a = dir.join("out_a.dump");
        let out_b = dir.join("out_b.dump");

        fs::write(&plain_in, b"SENSITIVE_POS_LEDGER_DATA_12345").expect("تعذر كتابة الملف");
        let hw_id = "TARS-5555-6666-7777";

        encrypt_backup_file(&plain_in, &tampered_body, hw_id).expect("فشل التشفير");

        // 1. تعديل بايت أخير (ضمن وسيلة المصادقة GCM tag أو البيانات)
        let mut body_bytes = fs::read(&tampered_body).expect("تعذر قراءة الملف المشفّر");
        let last_idx = body_bytes.len() - 1;
        body_bytes[last_idx] ^= 0xFF;
        fs::write(&tampered_body, &body_bytes).expect("تعذر كتابة الملف المعدّل");

        let body_err = decrypt_backup_file(&tampered_body, &out_a, hw_id)
            .expect_err("يجب كشف التلاعب في البيانات أو وسم GCM");
        assert!(!body_err.is_empty());

        // 2. تعديل الترويسة السحرية MAGIC_HEADER
        encrypt_backup_file(&plain_in, &tampered_header, hw_id).expect("فشل التشفير");
        let mut valid_enc = fs::read(&tampered_header).expect("تعذر قراءة النسخة");
        valid_enc[0] ^= b'X';
        fs::write(&tampered_header, &valid_enc).expect("تعذر الكتابة");

        let hdr_err = decrypt_backup_file(&tampered_header, &out_b, hw_id)
            .expect_err("يجب رفض الترويسة غير الصالحة");
        assert!(hdr_err.contains("ترويسة"));

        let _ = fs::remove_dir_all(&dir);
    }
}
