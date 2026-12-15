import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, like } from "drizzle-orm";
import { db, pool } from "../../db";
import { roles, userAuditLogs, users } from "../../db/schema";
import { fetchRecentUserAuditLogs } from "../../services/audit-log.service";
import {
  createUserAccount,
  getPermissionsForRole,
  loginWithCredentials,
  toggleUserActiveStatus,
  updateRolePermissions,
} from "../../services/auth.service";

describe("RBAC & User Audit Logs — اختبارات التكامل على PostgreSQL", () => {
  let adminUserId: number;
  let cashierUserId: number;
  const testAdminUsername = "test_rbac_admin";
  const testCashierUsername = "test_rbac_cashier";
  const testRoleCode = "test_custom_role";

  before(async () => {
    const admin = await createUserAccount({
      username: testAdminUsername,
      fullName: "مدير اختبار RBAC",
      password: "AdminPass@123",
      role: "admin",
    });
    adminUserId = admin.id;

    const cashier = await createUserAccount({
      username: testCashierUsername,
      fullName: "كاشير اختبار RBAC",
      password: "CashierPass@123",
      role: "cashier",
    });
    cashierUserId = cashier.id;
  });

  after(async () => {
    await db.delete(userAuditLogs).where(like(userAuditLogs.username, "test_rbac_%"));
    await db.delete(users).where(eq(users.id, adminUserId));
    await db.delete(users).where(eq(users.id, cashierUserId));
    await db.delete(roles).where(eq(roles.code, testRoleCode));
    await pool.end();
  });

  it("1. نجاح loginWithCredentials بكلمة المرور الصحيحة ورفض الخاطئة وتوثيق user_audit_logs", async () => {
    const session = await loginWithCredentials(testAdminUsername, "AdminPass@123");
    assert.equal(session.username, testAdminUsername);
    assert.equal(session.role, "admin");

    await assert.rejects(
      () => loginWithCredentials(testAdminUsername, "WrongPassword!"),
      /غير صحيحة/
    );

    const logs = await fetchRecentUserAuditLogs({ search: testAdminUsername });
    const actions = logs.map((l) => l.action);
    assert.ok(actions.includes("login_success"));
    assert.ok(actions.includes("login_failed"));
  });

  it("2. منع تعطيل الحساب الحالي (toggleUserActiveStatus) أثناء الجلسة النشطة ورفض دخول المعطّل", async () => {
    await assert.rejects(
      () =>
        toggleUserActiveStatus(adminUserId, false, {
          userId: adminUserId,
          username: testAdminUsername,
        }),
      /لا يمكن تعطيل الحساب الحالي/
    );

    // تعطيل حساب الكاشير من قِبل المدير ينجح ويمنع دخوله بعدها
    const updated = await toggleUserActiveStatus(cashierUserId, false, {
      userId: adminUserId,
      username: testAdminUsername,
    });
    assert.equal(updated.isActive, false);

    await assert.rejects(
      () => loginWithCredentials(testCashierUsername, "CashierPass@123"),
      /معطّل/
    );
  });

  it("3. تحديث صلاحيات الدور (updateRolePermissions) وتأثيرها الفوري على getPermissionsForRole", async () => {
    await updateRolePermissions(
      testRoleCode,
      ["pos.sell", "inventory.view", "ai.view"],
      { userId: adminUserId, username: testAdminUsername }
    );

    const perms = await getPermissionsForRole(testRoleCode);
    assert.deepEqual(perms.sort(), ["ai.view", "inventory.view", "pos.sell"]);
  });

  it("4. استرجاع الحركات من fetchRecentUserAuditLogs بالترتيب العكسي الأحدث أولاً", async () => {
    const logs = await fetchRecentUserAuditLogs({
      search: testAdminUsername,
      limit: 20,
    });
    assert.ok(logs.length >= 3);
    // أحدث حدث يجب أن يكون role_permissions_updated أو user_status_updated
    assert.equal(logs[0].action, "role_permissions_updated");
    // التحقق من الترتيب التنازلي للـ id
    for (let i = 1; i < logs.length; i++) {
      assert.ok(logs[i - 1].createdAt.getTime() >= logs[i].createdAt.getTime());
    }
  });
});
