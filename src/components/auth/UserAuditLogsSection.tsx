import React, { useMemo, useState } from "react";
import { History, RefreshCw, Search } from "lucide-react";
import type { UserAuditLogRow } from "../../services/audit-log.service";

interface UserAuditLogsSectionProps {
  initialLogs?: UserAuditLogRow[];
  onRefresh?: (action: string, search: string) => Promise<UserAuditLogRow[]>;
}

const ACTION_OPTIONS = [
  { value: "all", label: "جميع الأحداث" },
  { value: "login_success", label: "تسجيل دخول ناجح" },
  { value: "login_failed", label: "محاولة دخول فاشلة" },
  { value: "user_created", label: "إنشاء مستخدم" },
  { value: "user_status_updated", label: "تعديل حالة مستخدم" },
  { value: "role_permissions_updated", label: "تحديث صلاحيات دور" },
];

export function UserAuditLogsSection({
  initialLogs = [],
  onRefresh,
}: UserAuditLogsSectionProps) {
  const [logs, setLogs] = useState<UserAuditLogRow[]>(initialLogs);
  const [actionFilter, setActionFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(false);

  const visibleLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((l) => {
      if (actionFilter !== "all" && l.action !== actionFilter) return false;
      if (
        q &&
        !l.username.toLowerCase().includes(q) &&
        !(l.details ?? "").toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [logs, actionFilter, search]);

  const handleRefresh = async () => {
    if (!onRefresh) return;
    setLoading(true);
    try {
      setLogs(await onRefresh(actionFilter, search));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
      dir="rtl"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
          <History className="h-5 w-5 text-indigo-600" />
          <h3>سجل تدقيق حركات المستخدمين (user_audit_logs)</h3>
        </div>

        <button
          type="button"
          disabled={loading || !onRefresh}
          onClick={handleRefresh}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          <span>تحديث السجل</span>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <select
          value={actionFilter}
          onChange={(e) => setActionFilter(e.target.value)}
          className="rounded-xl border border-slate-300 px-3 py-2 text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
        >
          {ACTION_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>

        <div className="relative md:col-span-2">
          <Search className="pointer-events-none absolute right-3 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث باسم المستخدم أو تفاصيل الحدث..."
            className="w-full rounded-xl border border-slate-300 py-2 pl-3 pr-9 text-xs dark:border-slate-700 dark:bg-slate-950"
          />
        </div>
      </div>

      {visibleLogs.length === 0 ? (
        <p className="py-6 text-center text-xs text-slate-400">
          لا توجد سجلات مطابقة لعوامل التصفية الحالية.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-right text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                <th className="py-2">المستخدم</th>
                <th className="py-2">الحدث</th>
                <th className="py-2">التفاصيل</th>
                <th className="py-2">التوقيت</th>
              </tr>
            </thead>
            <tbody>
              {visibleLogs.map((row) => (
                <tr
                  key={row.id}
                  className="border-b border-slate-100 dark:border-slate-800/50"
                >
                  <td className="py-2 font-mono font-bold">{row.username}</td>
                  <td className="py-2">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-bold dark:bg-slate-800">
                      {row.action}
                    </span>
                  </td>
                  <td className="py-2 text-slate-600 dark:text-slate-300">
                    {row.details ?? "—"}
                  </td>
                  <td className="py-2 font-mono text-slate-400">
                    {new Date(row.createdAt).toLocaleString("ar-EG")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default UserAuditLogsSection;
