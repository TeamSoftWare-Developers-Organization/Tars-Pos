use argon2::{
    password_hash::{rand_core::OsRng, PasswordHash, PasswordHasher, PasswordVerifier, SaltString},
    Algorithm, Argon2, Params, Version,
};
use sea_orm::sea_query::{Expr, Func, OnConflict};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, EntityTrait,
    ModelTrait, QueryFilter, QueryOrder, QuerySelect, Set, TransactionTrait,
};
use serde::{Deserialize, Serialize};

use crate::entities::{permissions, role_permissions, roles, user_audit_logs, users};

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

async fn log_user_audit<C: ConnectionTrait>(
    db: &C,
    user_id: Option<i32>,
    username: &str,
    action: &str,
    details: Option<String>,
) -> Result<(), String> {
    let entry = user_audit_logs::ActiveModel {
        user_id: Set(user_id),
        username: Set(username.to_string()),
        action: Set(action.to_string()),
        details: Set(details),
        ..Default::default()
    };
    entry
        .insert(db)
        .await
        .map(|_| ())
        .map_err(|e| format!("فشل تسجيل حدث التدقيق ({}): {}", action, e))
}

async fn fetch_permissions_for_role<C: ConnectionTrait>(db: &C, role_code: &str) -> Vec<String> {
    let role_opt = roles::Entity::find()
        .filter(roles::Column::Code.eq(role_code))
        .one(db)
        .await
        .ok()
        .flatten();

    if let Some(role_model) = role_opt {
        if let Ok(perms) = role_model.find_related(permissions::Entity).all(db).await {
            if !perms.is_empty() {
                return perms.into_iter().map(|p| p.code).collect();
            }
        }
    }

    default_permissions_for_role(role_code)
}

pub async fn ensure_default_admin_user_sea(db: &DatabaseConnection) -> Result<(), String> {
    let existing = users::Entity::find()
        .filter(Expr::expr(Func::lower(Expr::col(users::Column::Username))).eq("admin"))
        .one(db)
        .await
        .map_err(|e| format!("تعذر فحص حساب admin الافتراضي: {}", e))?;

    match existing {
        None => {
            let hash = hash_password_impl("admin")?;
            let new_admin = users::ActiveModel {
                username: Set("admin".to_string()),
                full_name: Set("مدير النظام (Admin)".to_string()),
                password_hash: Set(hash),
                role: Set("admin".to_string()),
                is_active: Set(true),
                ..Default::default()
            };
            let _ = users::Entity::insert(new_admin)
                .on_conflict(
                    OnConflict::column(users::Column::Username)
                        .do_nothing()
                        .to_owned(),
                )
                .do_nothing()
                .exec(db)
                .await
                .map_err(|e| format!("فشل إنشاء حساب admin الافتراضي: {}", e))?;
            eprintln!(
                "[auth-diag] seeded missing 'admin' user with $argon2id$ hash (is_active=true)"
            );
        }
        Some(user) => {
            let current_hash = user.password_hash.trim();
            let has_valid_argon2id =
                current_hash.starts_with("$argon2id$") && PasswordHash::new(current_hash).is_ok();
            if !has_valid_argon2id {
                let was_active = user.is_active;
                let new_hash = hash_password_impl("admin")?;
                let mut active: users::ActiveModel = user.into();
                active.password_hash = Set(new_hash);
                active.is_active = Set(true);
                active
                    .update(db)
                    .await
                    .map_err(|e| format!("فشل تحديث تجزئة حساب admin: {}", e))?;
                eprintln!(
                    "[auth-diag] repaired invalid/legacy password_hash for 'admin' (was active={}) -> regenerated $argon2id$ hash",
                    was_active
                );
            }
        }
    }
    Ok(())
}

/// غلاف توافقي لاستدعاء تهيئة حساب admin من طبقة db.rs
pub async fn ensure_default_admin_user(_client: &tokio_postgres::Client) -> Result<(), String> {
    let db = crate::db::connect_sea_orm().await?;
    ensure_default_admin_user_sea(&db).await
}

pub async fn authenticate_user_db(
    username: String,
    password: String,
) -> Result<AuthenticatedUserSession, String> {
    let clean_username = username.trim().to_lowercase();
    if clean_username.is_empty() || password.trim().is_empty() {
        return Err("يرجى إدخال اسم المستخدم وكلمة المرور.".to_string());
    }

    let db = crate::db::connect_sea_orm().await?;
    ensure_default_admin_user_sea(&db).await?;

    let user_opt = users::Entity::find()
        .filter(Expr::expr(Func::lower(Expr::col(users::Column::Username))).eq(&clean_username))
        .one(&db)
        .await
        .map_err(|e| format!("تعذر التحقق من بيانات المستخدم: {}", e))?;

    let user = match user_opt {
        Some(u) => u,
        None => {
            let _ = log_user_audit(
                &db,
                None,
                &clean_username,
                "login_failed",
                Some("محاولة دخول باسم مستخدم غير موجود".to_string()),
            )
            .await;
            return Err("بيانات الدخول غير صحيحة أو الحساب معطّل.".to_string());
        }
    };

    let hash_prefix = if user.password_hash.trim().is_empty() {
        "<empty>"
    } else if user.password_hash.starts_with("$argon2id$") {
        "$argon2id$"
    } else if user.password_hash.starts_with("$argon2") {
        "$argon2*"
    } else {
        "<non-argon2>"
    };
    eprintln!(
        "[auth-diag] login attempt username='{}' is_active={} hash_prefix='{}' failed_attempts=0 locked_until=none",
        user.username, user.is_active, hash_prefix
    );

    if !user.is_active {
        let _ = log_user_audit(
            &db,
            Some(user.id),
            &user.username,
            "login_failed",
            Some("محاولة دخول لحساب معطّل".to_string()),
        )
        .await;
        return Err("الحساب معطّل ولا يمكنه تسجيل الدخول.".to_string());
    }

    if user.password_hash.trim().is_empty() || !user.password_hash.starts_with("$argon2") {
        let _ = log_user_audit(
            &db,
            Some(user.id),
            &user.username,
            "login_failed",
            Some("تجزئة كلمة المرور غير صالحة أو مفقودة".to_string()),
        )
        .await;
        return Err("تجزئة كلمة المرور في قاعدة البيانات غير صالحة؛ تم رفض الدخول.".to_string());
    }

    let valid = verify_password_impl(&password, &user.password_hash)?;

    if !valid {
        let _ = log_user_audit(
            &db,
            Some(user.id),
            &user.username,
            "login_failed",
            Some("كلمة مرور غير صحيحة".to_string()),
        )
        .await;
        return Err("كلمة المرور غير صحيحة.".to_string());
    }

    let perms = fetch_permissions_for_role(&db, &user.role).await;

    let _ = log_user_audit(
        &db,
        Some(user.id),
        &user.username,
        "login_success",
        Some(format!("دخول ناجح بالدور: {}", user.role)),
    )
    .await;

    Ok(AuthenticatedUserSession {
        user_id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        permissions: perms,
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
    let db = crate::db::connect_sea_orm().await?;
    ensure_default_admin_user_sea(&db).await?;

    let rows = users::Entity::find()
        .order_by_desc(users::Column::Id)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب قائمة المستخدمين: {}", e))?;

    let mut list = Vec::with_capacity(rows.len());
    for user in rows {
        let perms = fetch_permissions_for_role(&db, &user.role).await;
        list.push(UserDto {
            id: user.id,
            username: user.username,
            full_name: user.full_name,
            role: user.role,
            is_active: user.is_active,
            permissions: perms,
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

    let db = crate::db::connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة إنشاء المستخدم: {}", e))?;

    let dup = users::Entity::find()
        .filter(Expr::expr(Func::lower(Expr::col(users::Column::Username))).eq(&clean_username))
        .one(&tx)
        .await
        .map_err(|e| format!("فشل التحقق من تكرار اسم المستخدم: {}", e))?;
    if dup.is_some() {
        return Err(format!("اسم المستخدم '{}' مسجّل مسبقاً.", clean_username));
    }

    let inserted_user = users::ActiveModel {
        username: Set(clean_username.clone()),
        full_name: Set(clean_full_name),
        password_hash: Set(password_hash),
        role: Set(clean_role.clone()),
        is_active: Set(true),
        ..Default::default()
    }
    .insert(&tx)
    .await
    .map_err(|e| format!("فشل حفظ المستخدم في قاعدة البيانات: {}", e))?;

    // ضمان وجود الدور وصلاحياته في الجداول المرجعية عبر SeaORM
    let role_model = match roles::Entity::find()
        .filter(roles::Column::Code.eq(&clean_role))
        .one(&tx)
        .await
        .map_err(|e| format!("فشل مزامنة الدور '{}': {}", clean_role, e))?
    {
        Some(existing_role) => {
            let mut active: roles::ActiveModel = existing_role.into();
            active.name = Set(role_display_name(&clean_role).to_string());
            active
                .update(&tx)
                .await
                .map_err(|e| format!("فشل تحديث الدور '{}': {}", clean_role, e))?
        }
        None => roles::ActiveModel {
            code: Set(clean_role.clone()),
            name: Set(role_display_name(&clean_role).to_string()),
            is_system: Set(true),
            ..Default::default()
        }
        .insert(&tx)
        .await
        .map_err(|e| format!("فشل إنشاء الدور '{}': {}", clean_role, e))?,
    };

    for perm_code in &granted_perms {
        let perm_model = match permissions::Entity::find()
            .filter(permissions::Column::Code.eq(perm_code))
            .one(&tx)
            .await
            .map_err(|e| format!("فشل مزامنة الصلاحية '{}': {}", perm_code, e))?
        {
            Some(existing_perm) => existing_perm,
            None => permissions::ActiveModel {
                code: Set(perm_code.clone()),
                name: Set(perm_code.clone()),
                module: Set("system".to_string()),
                ..Default::default()
            }
            .insert(&tx)
            .await
            .map_err(|e| format!("فشل إنشاء الصلاحية '{}': {}", perm_code, e))?,
        };

        let link = role_permissions::ActiveModel {
            role_id: Set(role_model.id),
            permission_id: Set(perm_model.id),
            ..Default::default()
        };
        let _ = role_permissions::Entity::insert(link)
            .on_conflict(
                OnConflict::columns([
                    role_permissions::Column::RoleId,
                    role_permissions::Column::PermissionId,
                ])
                .do_nothing()
                .to_owned(),
            )
            .do_nothing()
            .exec(&tx)
            .await
            .map_err(|e| format!("فشل ربط الصلاحية '{}' بالدور: {}", perm_code, e))?;
    }

    let actor = actor_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("admin");
    log_user_audit(
        &tx,
        Some(inserted_user.id),
        actor,
        "user_created",
        Some(format!("إنشاء حساب '{}' بالدور: {}", clean_username, clean_role)),
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت معاملة إنشاء المستخدم: {}", e))?;

    Ok(UserDto {
        id: inserted_user.id,
        username: inserted_user.username,
        full_name: inserted_user.full_name,
        role: inserted_user.role,
        is_active: inserted_user.is_active,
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

    let db = crate::db::connect_sea_orm().await?;
    let tx = db
        .begin()
        .await
        .map_err(|e| format!("تعذر بدء معاملة تحديث حالة المستخدم: {}", e))?;

    let existing = users::Entity::find_by_id(target_user_id)
        .one(&tx)
        .await
        .map_err(|e| format!("فشل البحث عن المستخدم: {}", e))?
        .ok_or_else(|| format!("المستخدم رقم {} غير موجود.", target_user_id))?;

    let mut active: users::ActiveModel = existing.into();
    active.is_active = Set(is_active);
    let updated = active
        .update(&tx)
        .await
        .map_err(|e| format!("فشل تحديث حالة المستخدم: {}", e))?;

    let actor = actor_username
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("admin");

    log_user_audit(
        &tx,
        Some(target_user_id),
        actor,
        "user_status_updated",
        Some(format!(
            "{} حساب المستخدم '{}'",
            if is_active { "تفعيل" } else { "تعطيل" },
            updated.username
        )),
    )
    .await?;

    tx.commit()
        .await
        .map_err(|e| format!("تعذر تثبيت تحديث حالة المستخدم: {}", e))?;

    let perms = default_permissions_for_role(&updated.role);
    Ok(UserDto {
        id: updated.id,
        username: updated.username,
        full_name: updated.full_name,
        role: updated.role,
        is_active: updated.is_active,
        permissions: perms,
    })
}

pub async fn list_user_audit_logs_db(
    action: Option<String>,
    search: Option<String>,
) -> Result<Vec<UserAuditLogDto>, String> {
    let db = crate::db::connect_sea_orm().await?;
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

    let mut cond = Condition::all();
    if let Some(act) = action_filter {
        cond = cond.add(user_audit_logs::Column::Action.eq(act));
    }
    if let Some(pat) = search_pattern {
        cond = cond.add(
            Condition::any()
                .add(Expr::expr(Func::lower(Expr::col(user_audit_logs::Column::Username))).like(&pat))
                .add(
                    Expr::expr(Func::lower(Func::coalesce([
                        Expr::col(user_audit_logs::Column::Details).into(),
                        Expr::val("").into(),
                    ])))
                    .like(&pat),
                ),
        );
    }

    let rows = user_audit_logs::Entity::find()
        .filter(cond)
        .order_by_desc(user_audit_logs::Column::Id)
        .limit(100)
        .all(&db)
        .await
        .map_err(|e| format!("فشل جلب سجل تدقيق المستخدمين: {}", e))?;

    Ok(rows
        .into_iter()
        .map(|r| UserAuditLogDto {
            id: r.id,
            user_id: r.user_id,
            username: r.username,
            action: r.action,
            details: r.details,
            created_at: r.created_at.format("%Y-%m-%d %H:%M:%S").to_string(),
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
