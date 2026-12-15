use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};

fn build_argon2id() -> Argon2<'static> {
    // إعداد Argon2id القياسي الموصى به (مقاوم لهجمات الذاكرة وGPU)
    Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::default())
}

/// تجزئة كلمة المرور عبر Argon2id وإرجاع سلسلة PHC الكاملة (مع الملح والمعاملات)
pub fn hash_password_impl(password: &str) -> Result<String, String> {
    if password.len() < 4 {
        return Err("كلمة المرور قصيرة جداً (يجب ألا تقل عن 4 أحرف).".to_string());
    }
    let salt = SaltString::generate(&mut OsRng);
    let argon2 = build_argon2id();
    argon2
        .hash_password(password.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("فشل تشفير كلمة المرور عبر Argon2id: {}", e))
}

/// التحقق من تطابق كلمة المرور مع سلسلة PHC المخزّنة في قاعدة البيانات
pub fn verify_password_impl(password: &str, password_hash: &str) -> Result<bool, String> {
    let parsed_hash = PasswordHash::new(password_hash)
        .map_err(|e| format!("صيغة تجزئة كلمة المرور غير صالحة: {}", e))?;
    let argon2 = build_argon2id();
    Ok(argon2
        .verify_password(password.as_bytes(), &parsed_hash)
        .is_ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_argon2id_hash_and_verify() {
        let hash = hash_password_impl("TarsPos@2026").expect("hash should succeed");
        assert!(hash.starts_with("$argon2id$"));
        assert!(verify_password_impl("TarsPos@2026", &hash).unwrap());
        assert!(!verify_password_impl("WrongPassword", &hash).unwrap());
    }
}
