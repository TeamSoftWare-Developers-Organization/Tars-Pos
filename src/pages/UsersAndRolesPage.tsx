import React, { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Shield, UserPlus, Users } from "lucide-react";
import {
  DEFAULT_ROLE_PERMISSIONS,
  type AuthenticatedSession,
  type RoleCode,
} from "../services/auth.service";
import {
  createUserAccountApi,
  listUserAuditLogs,
  listUsers,
  toggleUserActiveApi,
} from "../services/tauriApi";
import { UserAuditLogsSection } from "../components/auth/UserAuditLogsSection";

export interface UserRowDto {
  id: number;
  username: string;
  fullName: string;
  role: string;
  isActive: boolean;
  permissions?: string[];
}

interface UsersAndRolesPageProps {
  currentSession?: AuthenticatedSession | null;
  initialUsers?: UserRowDto[];
  onCreateUser?: (input: {
    username: string;
    fullName: string;
    password: string;
    role: RoleCode;
  }) => Promise<UserRowDto>;
  onToggleUserActive?: (userId: number, isActive: boolean) => Promise<void>;
}

const ROLE_LABELS: Record<RoleCode, string> = {
  admin: "مدير النظام (صلاحيات كاملة)",
  cashier: "كاشير (نقطة البيع وسندات القبض)",
  accountant: "محاسب (المبيعات، الخزينة، إغلاق اليومية، AI)",
  warehouse_keeper: "أمين مخزن (المخزون والمشتريات والجرد)",
};

export function UsersAndRolesPage({
  currentSession = null,
  initialUsers = [],
  onCreateUser,
  onToggleUserActive,
}: UsersAndRolesPageProps) {
  const [usersList, setUsersList] = useState<UserRowDto[]>(initialUsers);
  const [username, setUsername] = useState("");
  const [fullName, setFullName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<RoleCode>("cashier");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const loadUsersFromDb = useCallback(async () => {
    try {
      const rows = await listUsers();
      setUsersList(rows);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }, []);

  useEffect(() => {
    if (initialUsers.length === 0) {
      loadUsersFromDb();
    }
  }, [initialUsers.length, loadUsersFromDb]);

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    setErr(null);
    try {
      const created = onCreateUser
        ? await onCreateUser({ username, fullName, password, role })
        : await createUserAccountApi(
            {
              username,
              fullName,
              password,
              role,
              permissions: DEFAULT_ROLE_PERMISSIONS[role] ?? [],
            },
            currentSession?.username
          );
      setUsername("");
      setFullName("");
      setPassword("");
      setMsg(`تم إنشاء حساب المستخدم "${created.username}" وحفظ صلاحياته في قاعدة البيانات بنجاح.`);
      if (!onCreateUser) {
        await loadUsersFromDb();
      } else {
        setUsersList((prev) => [created, ...prev]);
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setBusy(false);
    }
  };

  const handleToggle = async (u: UserRowDto) => {
    const nextState = !u.isActive;
    setErr(null);
    setMsg(null);
    try {
      if (onToggleUserActive) {
        await onToggleUserActive(u.id, nextState);
        setUsersList((prev) =>
          prev.map((row) =>
            row.id === u.id ? { ...row, isActive: nextState } : row
          )
        );
      } else {
        const updated = await toggleUserActiveApi(
          u.id,
          nextState,
          currentSession?.userId,
          currentSession?.username
        );
        setUsersList((prev) =>
          prev.map((row) => (row.id === u.id ? updated : row))
        );
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
          <Shield className="h-5 w-5 text-amber-600" />
          <h2 className="text-lg">إدارة المستخدمين والصلاحيات (RBAC)</h2>
        </div>
        <p className="mt-1 text-xs text-slate-500">
          تُشفّر جميع كلمات المرور محلياً عبر Argon2id في نواة Rust، وتُضبط الشاشات المسموحة لكل دور تلقائياً.
        </p>
      </div>

      {msg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{msg}</span>
        </div>
      )}
      {err && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {err}
        </div>
      )}

      {/* نموذج إنشاء مستخدم */}
      <form
        onSubmit={handleAddUser}
        className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-5 dark:border-slate-800 dark:bg-slate-900"
      >
        <input
          required
          placeholder="اسم المستخدم (login)"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        <input
          required
          placeholder="الاسم الكامل"
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        <input
          required
          type="password"
          minLength={4}
          placeholder="كلمة المرور"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        />
        <select
          value={role}
          onChange={(e) => setRole(e.target.value as RoleCode)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
        >
          {(Object.keys(ROLE_LABELS) as RoleCode[]).map((code) => (
            <option key={code} value={code}>
              {ROLE_LABELS[code]}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700"
        >
          <UserPlus className="h-4 w-4" />
          <span>إضافة مستخدم</span>
        </button>
      </form>

      {/* جدول المستخدمين */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 font-extrabold">
          <Users className="h-5 w-5 text-amber-600" />
          <span>المستخدمون المسجّلون ({usersList.length})</span>
        </div>

        <div className="space-y-2">
          {usersList.map((u) => (
            <div
              key={u.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 p-3 text-sm dark:border-slate-800"
            >
              <div>
                <p className="font-bold">
                  {u.fullName}{" "}
                  <span className="font-mono text-xs text-slate-500">
                    (@{u.username})
                  </span>
                </p>
                <p className="text-xs text-slate-500">
                  الدور: {ROLE_LABELS[u.role as RoleCode] ?? u.role} | الصلاحيات:{" "}
                  {(
                    (u.permissions && u.permissions.length > 0
                      ? u.permissions
                      : DEFAULT_ROLE_PERMISSIONS[u.role as RoleCode]) ?? []
                  ).join(", ")}
                </p>
              </div>

              <button
                type="button"
                onClick={() => handleToggle(u)}
                className={`rounded-lg px-3 py-1.5 text-xs font-bold ${
                  u.isActive
                    ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                    : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                }`}
              >
                {u.isActive ? "نشط (اضغط للتعطيل)" : "معطّل (اضغط للتفعيل)"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* سجل تدقيق حركات المستخدمين */}
      <UserAuditLogsSection
        onRefresh={async (action, search) => {
          const rows = await listUserAuditLogs(action, search);
          return rows.map((r) => ({
            id: r.id,
            userId: r.userId,
            username: r.username,
            action: r.action,
            details: r.details,
            createdAt: new Date(r.createdAt),
          }));
        }}
      />
    </div>
  );
}

export default UsersAndRolesPage;
