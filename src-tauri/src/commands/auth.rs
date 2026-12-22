use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use serde::Serialize;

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
    if password.trim().is_empty() {
        return Ok(false);
    }
    let clean_hash = password_hash.trim();
    if clean_hash.is_empty() || !clean_hash.starts_with("$argon2") {
        return Err("تجزئة كلمة المرور في قاعدة البيانات غير صالحة أو مفقودة.".to_string());
    }
    let parsed_hash = PasswordHash::new(clean_hash)
        .map_err(|e| format!("صيغة تجزئة كلمة المرور غير صالحة: {}", e))?;
    let argon2 = build_argon2id();
    Ok(argon2
        .verify_password(password.as_bytes(), &parsed_hash)
        .is_ok())
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthenticatedUserSession {
    pub user_id: i32,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub permissions: Vec<String>,
}

fn default_permissions_for_role(role: &str) -> Vec<String> {
    match role {
        "admin" => vec![
            "pos.sell",
            "inventory.view",
            "treasury.manage",
            "closing.manage",
            "ai.view",
            "backup.manage",
            "settings.manage",
            "users.manage",
        ],
        "accountant" => vec![
            "inventory.view",
            "treasury.manage",
            "closing.manage",
            "ai.view",
            "backup.manage",
        ],
        "warehouse_keeper" => vec!["inventory.view", "ai.view"],
        _ => vec!["pos.sell", "closing.manage"],
    }
    .into_iter()
    .map(String::from)
    .collect()
}

pub async fn authenticate_user_db(
    username: String,
    password: String,
) -> Result<AuthenticatedUserSession, String> {
    let clean_username = username.trim().to_lowercase();
    if clean_username.is_empty() || password.trim().is_empty() {
        return Err("يرجى إدخال اسم المستخدم وكلمة المرور.".to_string());
    }

    let client = crate::db::connect_db().await?;
    let row_opt = client
        .query_opt(
            "SELECT id, username, full_name, password_hash, role, is_active
             FROM users
             WHERE LOWER(username) = $1
             LIMIT 1",
            &[&clean_username],
        )
        .await
        .map_err(|e| format!("تعذر التحقق من بيانات المستخدم: {}", e))?;

    let row = match row_opt {
        Some(r) => r,
        None => {
            let _ = client
                .execute(
                    "INSERT INTO user_audit_logs (user_id, username, action, details)
                     VALUES (NULL, $1, 'login_failed', 'محاولة دخول باسم مستخدم غير موجود')",
                    &[&clean_username],
                )
                .await;
            return Err("بيانات الدخول غير صحيحة أو الحساب معطّل.".to_string());
        }
    };

    let user_id: i32 = row.get(0);
    let db_username: String = row.get(1);
    let full_name: String = row.get(2);
    let password_hash: String = row.get(3);
    let role: String = row.get(4);
    let is_active: bool = row.get(5);

    if !is_active {
        let _ = client
            .execute(
                "INSERT INTO user_audit_logs (user_id, username, action, details)
                 VALUES ($1, $2, 'login_failed', 'محاولة دخول لحساب معطّل')",
                &[&user_id, &db_username],
            )
            .await;
        return Err("الحساب معطّل ولا يمكنه تسجيل الدخول.".to_string());
    }

    if password_hash.trim().is_empty() || !password_hash.starts_with("$argon2") {
        let _ = client
            .execute(
                "INSERT INTO user_audit_logs (user_id, username, action, details)
                 VALUES ($1, $2, 'login_failed', 'تجزئة كلمة المرور غير صالحة أو مفقودة')",
                &[&user_id, &db_username],
            )
            .await;
        return Err("تجزئة كلمة المرور في قاعدة البيانات غير صالحة؛ تم رفض الدخول.".to_string());
    }

    let valid = verify_password_impl(&password, &password_hash)?;

    if !valid {
        let _ = client
            .execute(
                "INSERT INTO user_audit_logs (user_id, username, action, details)
                 VALUES ($1, $2, 'login_failed', 'كلمة مرور غير صحيحة')",
                &[&user_id, &db_username],
            )
            .await;
        return Err("كلمة المرور غير صحيحة.".to_string());
    }

    let perm_rows = client
        .query(
            "SELECT p.code
             FROM role_permissions rp
             JOIN roles r ON r.id = rp.role_id
             JOIN permissions p ON p.id = rp.permission_id
             WHERE r.code = $1",
            &[&role],
        )
        .await
        .unwrap_or_default();

    let permissions = if perm_rows.is_empty() {
        default_permissions_for_role(&role)
    } else {
        perm_rows.into_iter().map(|r| r.get::<_, String>(0)).collect()
    };

    let _ = client
        .execute(
            "INSERT INTO user_audit_logs (user_id, username, action, details)
             VALUES ($1, $2, 'login_success', $3)",
            &[&user_id, &db_username, &format!("دخول ناجح بالدور: {}", role)],
        )
        .await;

    Ok(AuthenticatedUserSession {
        user_id,
        username: db_username,
        full_name,
        role,
        permissions,
    })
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
        assert!(!verify_password_impl("شيمهى", &hash).unwrap());
        assert!(!verify_password_impl("   ", &hash).unwrap());
        assert!(verify_password_impl("TarsPos@2026", "").is_err());
        assert!(verify_password_impl("TarsPos@2026", "plaintext_or_invalid").is_err());
    }
}
