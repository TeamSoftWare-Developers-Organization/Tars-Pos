use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use serde::{Deserialize, Serialize};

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

pub async fn ensure_default_admin_user(client: &tokio_postgres::Client) -> Result<(), String> {
    let existing = client
        .query_opt(
            "SELECT id, password_hash, is_active FROM users WHERE LOWER(username) = 'admin' LIMIT 1",
            &[],
        )
        .await
        .map_err(|e| format!("تعذر فحص حساب admin الافتراضي: {}", e))?;

    match existing {
        None => {
            let hash = hash_password_impl("admin")?;
            client
                .execute(
                    "INSERT INTO users (username, full_name, password_hash, role, is_active)
                     VALUES ('admin', 'مدير النظام (Admin)', $1, 'admin', true)
                     ON CONFLICT (username) DO NOTHING",
                    &[&hash],
                )
                .await
                .map_err(|e| format!("فشل إنشاء حساب admin الافتراضي: {}", e))?;
            eprintln!("[auth-diag] seeded missing 'admin' user with $argon2id$ hash (is_active=true)");
        }
        Some(row) => {
            let id: i32 = row.get(0);
            let current_hash: String = row.get(1);
            let is_active: bool = row.get(2);
            let has_valid_argon2id = current_hash.trim().starts_with("$argon2id$")
                && PasswordHash::new(current_hash.trim()).is_ok();
            if !has_valid_argon2id {
                let new_hash = hash_password_impl("admin")?;
                client
                    .execute(
                        "UPDATE users SET password_hash = $1, is_active = true WHERE id = $2",
                        &[&new_hash, &id],
                    )
                    .await
                    .map_err(|e| format!("فشل تحديث تجزئة حساب admin: {}", e))?;
                eprintln!(
                    "[auth-diag] repaired invalid/legacy password_hash for 'admin' (was active={}) -> regenerated $argon2id$ hash",
                    is_active
                );
            }
        }
    }
    Ok(())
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
    ensure_default_admin_user(&client).await?;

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

    let hash_prefix = if password_hash.trim().is_empty() {
        "<empty>"
    } else if password_hash.starts_with("$argon2id$") {
        "$argon2id$"
    } else if password_hash.starts_with("$argon2") {
        "$argon2*"
    } else {
        "<non-argon2>"
    };
    eprintln!(
        "[auth-diag] login attempt username='{}' is_active={} hash_prefix='{}' failed_attempts=0 locked_until=none",
        db_username, is_active, hash_prefix
    );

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

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserDto {
    pub id: i32,
    pub username: String,
    pub full_name: String,
    pub role: String,
    pub is_active: bool,
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateUserRequest {
    pub username: String,
    pub full_name: String,
    pub password: String,
    pub role: String,
    pub permissions: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserAuditLogDto {
    pub id: i32,
    pub user_id: Option<i32>,
    pub username: String,
    pub action: String,
    pub details: Option<String>,
    pub created_at: String,
}

fn role_display_name(role: &str) -> &'static str {
    match role {
        "admin" => "مدير النظام",
        "accountant" => "محاسب",
        "warehouse_keeper" => "أمين مخزن",
        _ => "أمين صندوق / كاشير",
    }
}

pub async fn list_users_db() -> Result<Vec<UserDto>, String> {
    let client = crate::db::connect_db().await?;
    ensure_default_admin_user(&client).await?;

    let rows = client
        .query(
            "SELECT id, username, full_name, role, is_active
             FROM users
             ORDER BY id DESC",
            &[],
        )
        .await
        .map_err(|e| format!("فشل جلب قائمة المستخدمين: {}", e))?;

    let mut list = Vec::with_capacity(rows.len());
    for row in rows {
        let role: String = row.get(3);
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
        list.push(UserDto {
            id: row.get(0),
            username: row.get(1),
            full_name: row.get(2),
            role,
            is_active: row.get(4),
            permissions,
        });
    }

    Ok(list)
}

pub async fn create_user_db(
    req: CreateUserRequest,
    actor_username: Option<String>,
) -> Result<UserDto, String> {
    let clean_username = req.username.trim().to_lowercase();
    let clean_full_name = req.full_name.trim().to_string();
    let clean_role = match req.role.trim() {
        "admin" | "cashier" | "accountant" | "warehouse_keeper" => req.role.trim().to_string(),
        other => {
            return Err(format!("الدور المحدد غير صالح: {}", other));
        }
    };

    if clean_username.is_empty() {
        return Err("يرجى إدخال اسم المستخدم (login).".to_string());
    }
    if clean_full_name.is_empty() {
        return Err("يرجى إدخال الاسم الكامل للمستخدم.".to_string());
    }
    if req.password.trim().len() < 4 {
        return Err("كلمة المرور قصيرة جداً (يجب ألا تقل عن 4 أحرف).".to_string());
    }

    let password_hash = hash_password_impl(&req.password)?;
    let granted_perms = match req.permissions {
        Some(p) if !p.is_empty() => p,
        _ => default_permissions_for_role(&clean_role),
    };

    let mut client = crate::db::connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة إنشاء المستخدم: {}", e))?;

    let dup = tx
        .query_opt(
            "SELECT id FROM users WHERE LOWER(username) = $1 LIMIT 1",
            &[&clean_username],
        )
        .await
        .map_err(|e| format!("فشل التحقق من تكرار اسم المستخدم: {}", e))?;
    if dup.is_some() {
        return Err(format!("اسم المستخدم '{}' مسجّل مسبقاً.", clean_username));
    }

    let user_row = tx
        .query_one(
            "INSERT INTO users (username, full_name, password_hash, role, is_active)
             VALUES ($1, $2, $3, $4, true)
             RETURNING id, username, full_name, role, is_active",
            &[&clean_username, &clean_full_name, &password_hash, &clean_role],
        )
        .await
        .map_err(|e| format!("فشل حفظ المستخدم في قاعدة البيانات: {}", e))?;

    let new_user_id: i32 = user_row.get(0);

    // ضمان وجود الدور وصلاحياته في الجداول المرجعية
    let role_row = tx
        .query_one(
            "INSERT INTO roles (code, name, is_system)
             VALUES ($1, $2, true)
             ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name
             RETURNING id",
            &[&clean_role, &role_display_name(&clean_role)],
        )
        .await
        .map_err(|e| format!("فشل مزامنة الدور '{}': {}", clean_role, e))?;
    let role_id: i32 = role_row.get(0);

    for perm_code in &granted_perms {
        let perm_row = tx
            .query_one(
                "INSERT INTO permissions (code, name, module)
                 VALUES ($1, $1, 'system')
                 ON CONFLICT (code) DO UPDATE SET code = EXCLUDED.code
                 RETURNING id",
                &[perm_code],
            )
            .await
            .map_err(|e| format!("فشل مزامنة الصلاحية '{}': {}", perm_code, e))?;
        let perm_id: i32 = perm_row.get(0);
        tx.execute(
            "INSERT INTO role_permissions (role_id, permission_id)
             VALUES ($1, $2)
             ON CONFLICT (role_id, permission_id) DO NOTHING",
            &[&role_id, &perm_id],
        )
        .await
        .map_err(|e| format!("فشل ربط الصلاحية '{}' بالدور: {}", perm_code, e))?;
    }

    let actor = actor_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("admin");
    tx.execute(
        "INSERT INTO user_audit_logs (user_id, username, action, details)
         VALUES ($1, $2, 'user_created', $3)",
        &[
            &new_user_id,
            &actor,
            &format!("إنشاء حساب '{}' بالدور: {}", clean_username, clean_role),
        ],
    )
    .await
    .map_err(|e| format!("فشل تسجيل حدث إنشاء المستخدم: {}", e))?;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت معاملة إنشاء المستخدم: {}", e))?;

    Ok(UserDto {
        id: new_user_id,
        username: user_row.get(1),
        full_name: user_row.get(2),
        role: user_row.get(3),
        is_active: user_row.get(4),
        permissions: granted_perms,
    })
}

pub async fn toggle_user_active_db(
    target_user_id: i32,
    is_active: bool,
    actor_user_id: Option<i32>,
    actor_username: Option<String>,
) -> Result<UserDto, String> {
    if !is_active && actor_user_id == Some(target_user_id) {
        return Err("لا يمكن تعطيل الحساب الحالي أثناء الجلسة النشطة.".to_string());
    }

    let mut client = crate::db::connect_db().await?;
    let tx = client
        .transaction()
        .await
        .map_err(|e| format!("تعذر بدء معاملة تحديث حالة المستخدم: {}", e))?;

    let row = tx
        .query_opt(
            "UPDATE users SET is_active = $2 WHERE id = $1
             RETURNING id, username, full_name, role, is_active",
            &[&target_user_id, &is_active],
        )
        .await
        .map_err(|e| format!("فشل تحديث حالة المستخدم: {}", e))?
        .ok_or_else(|| format!("المستخدم رقم {} غير موجود.", target_user_id))?;

    let updated_username: String = row.get(1);
    let updated_role: String = row.get(3);
    let actor = actor_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("admin");

    tx.execute(
        "INSERT INTO user_audit_logs (user_id, username, action, details)
         VALUES ($1, $2, 'user_status_updated', $3)",
        &[
            &target_user_id,
            &actor,
            &format!(
                "{} حساب المستخدم '{}'",
                if is_active { "تفعيل" } else { "تعطيل" },
                updated_username
            ),
        ],
    )
    .await
    .map_err(|e| format!("فشل تسجيل حدث تعديل الحالة: {}", e))?;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت تحديث حالة المستخدم: {}", e))?;

    Ok(UserDto {
        id: row.get(0),
        username: updated_username,
        full_name: row.get(2),
        role: updated_role.clone(),
        is_active: row.get(4),
        permissions: default_permissions_for_role(&updated_role),
    })
}

pub async fn list_user_audit_logs_db(
    action: Option<String>,
    search: Option<String>,
) -> Result<Vec<UserAuditLogDto>, String> {
    let client = crate::db::connect_db().await?;
    let action_filter = action
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty() && *s != "all")
        .map(str::to_string);
    let search_pattern = search
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| format!("%{}%", s.to_lowercase()));

    let rows = client
        .query(
            "SELECT id, user_id, username, action, details, created_at::text
             FROM user_audit_logs
             WHERE ($1::text IS NULL OR action = $1)
               AND ($2::text IS NULL OR LOWER(username) LIKE $2 OR LOWER(COALESCE(details, '')) LIKE $2)
             ORDER BY id DESC
             LIMIT 100",
            &[&action_filter, &search_pattern],
        )
        .await
        .map_err(|e| format!("فشل جلب سجل تدقيق المستخدمين: {}", e))?;

    Ok(rows
        .into_iter()
        .map(|r| UserAuditLogDto {
            id: r.get(0),
            user_id: r.get(1),
            username: r.get(2),
            action: r.get(3),
            details: r.get(4),
            created_at: r.get(5),
        })
        .collect())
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

        let admin_hash = hash_password_impl("admin").expect("admin hash should succeed");
        assert!(admin_hash.starts_with("$argon2id$"));
        assert!(verify_password_impl("admin", &admin_hash).unwrap());
        assert!(!verify_password_impl("شيمهى", &admin_hash).unwrap());
    }
}
