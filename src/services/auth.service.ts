import { eq } from "drizzle-orm";
import { db } from "../db";
import {
  permissions,
  rolePermissions,
  roles,
  userAuditLogs,
  users,
} from "../db/schema";

export type PermissionCode =
  | "pos.sell"
  | "inventory.view"
  | "treasury.manage"
  | "closing.manage"
  | "ai.view"
  | "backup.manage"
  | "settings.manage"
  | "users.manage";

export type RoleCode = "admin" | "cashier" | "accountant" | "warehouse_keeper";

export interface AuthenticatedSession {
  userId: number;
  username: string;
  fullName: string;
  role: RoleCode | string;
  permissions: PermissionCode[];
}

export const DEFAULT_ROLE_PERMISSIONS: Record<RoleCode, PermissionCode[]> = {
  admin: [
    "pos.sell",
    "inventory.view",
    "treasury.manage",
    "closing.manage",
    "ai.view",
    "backup.manage",
    "settings.manage",
    "users.manage",
  ],
  cashier: ["pos.sell", "treasury.manage"],
  accountant: [
    "pos.sell",
    "treasury.manage",
    "closing.manage",
    "ai.view",
    "inventory.view",
  ],
  warehouse_keeper: ["inventory.view", "ai.view"],
};

export type TauriInvokeFn = <T>(
  cmd: string,
  args?: Record<string, unknown>
) => Promise<T>;

/**
 * حارس الصلاحيات (Permission Guard): يفحص امتلاك الجلسة لصلاحية معينة
 */
export function hasPermission(
  session: AuthenticatedSession | null,
  permission: PermissionCode
): boolean {
  if (!session) return false;
  if (session.role === "admin") return true;
  return session.permissions.includes(permission);
}

/**
 * تسجيل عملية أمنية في سجل user_audit_logs
 */
export async function recordAuditLog(params: {
  userId?: number | null;
  username: string;
  action: string;
  details?: string | null;
}) {
  await db.insert(userAuditLogs).values({
    userId: params.userId ?? null,
    username: params.username,
    action: params.action,
    details: params.details ?? null,
  });
}

/**
 * تسجيل الدخول والتحقق من كلمة المرور عبر أمر Rust (verify_password / Argon2id)
 */
export async function loginWithCredentials(
  username: string,
  password: string,
  invoke?: TauriInvokeFn
): Promise<AuthenticatedSession> {
  const cleanUsername = username.trim().toLowerCase();
  if (!cleanUsername || !password.trim()) {
    throw new Error("يرجى إدخال اسم المستخدم وكلمة المرور.");
  }

  const user = await db.query.users.findFirst({
    where: eq(users.username, cleanUsername),
  });

  if (!user || !user.isActive) {
    await recordAuditLog({
      username: cleanUsername,
      action: "login_failed",
      details: "اسم مستخدم غير موجود أو حساب معطّل",
    });
    throw new Error("بيانات الدخول غير صحيحة أو الحساب معطّل.");
  }

  let valid = false;
  if (invoke && user.passwordHash.startsWith("$argon2")) {
    valid = await invoke<boolean>("verify_password", {
      password,
      passwordHash: user.passwordHash,
    });
  } else {
    valid = false;
  }

  if (!valid) {
    await recordAuditLog({
      userId: user.id,
      username: user.username,
      action: "login_failed",
      details: "كلمة مرور غير صحيحة",
    });
    throw new Error("كلمة المرور غير صحيحة.");
  }

  // جلب صلاحيات الدور من قاعدة البيانات (أو الافتراضية للدور)
  const roleRow = await db.query.roles.findFirst({
    where: eq(roles.code, user.role),
  });

  let grantedPerms: PermissionCode[] =
    DEFAULT_ROLE_PERMISSIONS[user.role as RoleCode] ?? ["pos.sell"];

  if (roleRow) {
    const dbPerms = await db
      .select({ code: permissions.code })
      .from(rolePermissions)
      .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
      .where(eq(rolePermissions.roleId, roleRow.id));

    if (dbPerms.length > 0) {
      grantedPerms = dbPerms.map((p) => p.code as PermissionCode);
    }
  }

  await recordAuditLog({
    userId: user.id,
    username: user.username,
    action: "login_success",
    details: `دخول ناجح بالدور: ${user.role}`,
  });

  return {
    userId: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    permissions: grantedPerms,
  };
}

/**
 * إنشاء حساب مستخدم جديد مع تشفير كلمة المرور عبر Rust Argon2id
 */
export async function createUserAccount(
  input: {
    username: string;
    fullName: string;
    password: string;
    role: RoleCode;
  },
  invoke?: TauriInvokeFn
) {
  if (!invoke) {
    throw new Error("إنشاء الحساب يتطلب تشفير كلمة المرور عبر نواة Rust (Argon2id).");
  }
  const passwordHash = await invoke<string>("hash_password", { password: input.password });

  const [created] = await db
    .insert(users)
    .values({
      username: input.username.trim().toLowerCase(),
      fullName: input.fullName.trim(),
      passwordHash,
      role: input.role,
      isActive: true,
    })
    .returning({
      id: users.id,
      username: users.username,
      fullName: users.fullName,
      role: users.role,
      isActive: users.isActive,
    });

  return created;
}

export async function toggleUserActive(userId: number, isActive: boolean) {
  const [updated] = await db
    .update(users)
    .set({ isActive })
    .where(eq(users.id, userId))
    .returning();
  return updated ?? null;
}

/**
 * تفعيل أو تعطيل حساب مستخدم مع منع تعطيل الحساب الحالي أثناء الجلسة النشطة وتوثيق الحدث
 */
export async function toggleUserActiveStatus(
  targetUserId: number,
  isActive: boolean,
  actor: Pick<AuthenticatedSession, "userId" | "username">
) {
  if (!isActive && targetUserId === actor.userId) {
    throw new Error("لا يمكن تعطيل الحساب الحالي أثناء الجلسة النشطة.");
  }

  const [updated] = await db
    .update(users)
    .set({ isActive })
    .where(eq(users.id, targetUserId))
    .returning();

  if (!updated) {
    throw new Error(`المستخدم رقم ${targetUserId} غير موجود.`);
  }

  await recordAuditLog({
    userId: actor.userId,
    username: actor.username,
    action: "user_status_updated",
    details: `${isActive ? "تفعيل" : "تعطيل"} حساب المستخدم '${updated.username}'`,
  });

  return updated;
}

/**
 * جلب الصلاحيات المسجّلة لدور معين في قاعدة البيانات (مع fallback للصلاحيات الافتراضية)
 */
export async function getPermissionsForRole(
  roleCode: RoleCode | string
): Promise<PermissionCode[]> {
  const roleRow = await db.query.roles.findFirst({
    where: eq(roles.code, roleCode),
  });
  if (!roleRow) {
    return DEFAULT_ROLE_PERMISSIONS[roleCode as RoleCode] ?? [];
  }

  const rows = await db
    .select({ code: permissions.code })
    .from(rolePermissions)
    .innerJoin(permissions, eq(permissions.id, rolePermissions.permissionId))
    .where(eq(rolePermissions.roleId, roleRow.id));

  return rows.map((r) => r.code as PermissionCode);
}

/**
 * تحديث صلاحيات دور معين في role_permissions وتوثيق التعديل في user_audit_logs
 */
export async function updateRolePermissions(
  roleCode: RoleCode | string,
  permissionCodes: PermissionCode[],
  actor: Pick<AuthenticatedSession, "userId" | "username">
): Promise<PermissionCode[]> {
  const uniqueCodes = [...new Set(permissionCodes)];

  await db.transaction(async (tx) => {
    // ضمان وجود الدور في جدول roles
    const [roleRow] = await tx
      .insert(roles)
      .values({
        code: roleCode,
        name: roleCode,
        isSystem: true,
      })
      .onConflictDoUpdate({
        target: roles.code,
        set: { name: roleCode },
      })
      .returning();

    // حذف الصلاحيات القديمة للدور
    await tx
      .delete(rolePermissions)
      .where(eq(rolePermissions.roleId, roleRow.id));

    // ضمان وجود الصلاحيات في جدول permissions وربطها بالدور
    for (const code of uniqueCodes) {
      const [permRow] = await tx
        .insert(permissions)
        .values({
          code,
          name: code,
          module: code.split(".")[0] || "general",
        })
        .onConflictDoUpdate({
          target: permissions.code,
          set: { name: code },
        })
        .returning();

      await tx
        .insert(rolePermissions)
        .values({
          roleId: roleRow.id,
          permissionId: permRow.id,
        })
        .onConflictDoNothing();
    }
  });

  await recordAuditLog({
    userId: actor.userId,
    username: actor.username,
    action: "role_permissions_updated",
    details: `تحديث صلاحيات الدور '${roleCode}': [${uniqueCodes.join(", ")}]`,
  });

  return uniqueCodes;
}
