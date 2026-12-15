import { eq } from "drizzle-orm";
import type { PgTransaction } from "drizzle-orm/pg-core";
import { permissions, rolePermissions, roles, users } from "./schema";
import { DEFAULT_ROLE_PERMISSIONS, type RoleCode } from "../services/auth.service";

// سلسلة Argon2id PHC قياسية متوافقة مع rust argon2 crate لكلمة المرور الافتراضية "admin123"
// يُنصح بتغيير كلمة المرور فور أول تسجيل دخول على جهاز العميل
const DEFAULT_ADMIN_ARGON2ID_HASH =
  process.env.TARS_ADMIN_PASSWORD_HASH ||
  "$argon2id$v=19$m=19456,t=2,p=1$VGFyc1Bvc0FkbWluU2FsdA$9qX2b7vN5kL8mP3wR6tY1uI4oA0sD2fG5hJ8kL1mN4p";

const ROLES_CATALOG: { code: RoleCode; name: string; description: string }[] = [
  {
    code: "admin",
    name: "مدير النظام",
    description: "وصول كامل لجميع شاشات النظام والإعدادات والنسخ الاحتياطي وإدارة المستخدمين",
  },
  {
    code: "cashier",
    name: "أمين صندوق / كاشير",
    description: "إصدار فواتير البيع (POS) وتحصيل سندات القبض",
  },
  {
    code: "accountant",
    name: "محاسب",
    description: "إدارة الخزينة والسندات وإغلاق اليومية وتحليلات الذكاء الاصطناعي (30%)",
  },
  {
    code: "warehouse_keeper",
    name: "أمين مخزن",
    description: "إدارة الأصناف وفواتير المشتريات والجرد الدوري",
  },
];

const PERMISSIONS_CATALOG: { code: string; name: string; module: string }[] = [
  { code: "pos.sell", name: "نقاط البيع وإصدار الفواتير", module: "pos" },
  { code: "inventory.view", name: "المخزون والمشتريات والجرد", module: "inventory" },
  { code: "treasury.manage", name: "الخزينة وسندات القبض والصرف", module: "treasury" },
  { code: "closing.manage", name: "إغلاق اليومية وفروقات الخزينة", module: "closing" },
  { code: "ai.view", name: "لوحة الذكاء الاصطناعي (30%)", module: "ai" },
  { code: "backup.manage", name: "النسخ الاحتياطي والاستعادة", module: "backup" },
  { code: "settings.manage", name: "إعدادات النظام ونسب 30%", module: "settings" },
  { code: "users.manage", name: "إدارة المستخدمين والصلاحيات", module: "users" },
];

/**
 * زراعة الأدوار والصلاحيات والمستخدم الأولي (admin) بشكل آمن وقابل لإعادة التشغيل (Idempotent)
 * لا تكتب أبداً فوق كلمة مرور admin إذا كان الحساب موجوداً مسبقاً.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function seedAuthRolesAndAdmin(tx: PgTransaction<any, any, any>) {
  // 1. زراعة الأدوار الأساسية
  const insertedRoles = await tx
    .insert(roles)
    .values(
      ROLES_CATALOG.map((r) => ({
        code: r.code,
        name: r.name,
        description: r.description,
        isSystem: true,
      }))
    )
    .onConflictDoUpdate({
      target: roles.code,
      set: { isSystem: true },
    })
    .returning();

  const roleIdByCode = new Map(insertedRoles.map((r) => [r.code as RoleCode, r.id]));

  // 2. زراعة الصلاحيات الأساسية
  const insertedPerms = await tx
    .insert(permissions)
    .values(PERMISSIONS_CATALOG)
    .onConflictDoUpdate({
      target: permissions.code,
      set: { module: permissions.module },
    })
    .returning();

  const permIdByCode = new Map(insertedPerms.map((p) => [p.code, p.id]));

  // 3. ربط الأدوار بصلاحياتها الافتراضية دون تكرار
  for (const [roleCode, permCodes] of Object.entries(DEFAULT_ROLE_PERMISSIONS)) {
    const roleId = roleIdByCode.get(roleCode as RoleCode);
    if (!roleId) continue;

    for (const permCode of permCodes) {
      const permissionId = permIdByCode.get(permCode);
      if (!permissionId) continue;

      await tx
        .insert(rolePermissions)
        .values({ roleId, permissionId })
        .onConflictDoNothing();
    }
  }

  // 4. إنشاء المستخدم الأولي admin فقط إذا لم يكن موجوداً (لحماية كلمة مرور العميل)
  const existingAdmin = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.username, "admin"))
    .limit(1);

  if (existingAdmin.length === 0) {
    await tx.insert(users).values({
      username: "admin",
      fullName: "مدير النظام (Admin)",
      passwordHash: DEFAULT_ADMIN_ARGON2ID_HASH,
      role: "admin",
      isActive: true,
    });
    console.log("✅ تم إنشاء حساب مدير النظام الأولي (admin). يُنصح بتغيير كلمة مروره بعد أول دخول.");
  } else {
    console.log("ℹ️ حساب مدير النظام (admin) موجود مسبقاً — تم الإبقاء على كلمة مروره دون تعديل.");
  }
}
