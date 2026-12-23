import React, { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  FolderOpen,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import type { BackupResult } from "../tauri-types";
import type { BackupLogRow } from "../services/backup.service";

interface RestoreBackupResult {
  success: boolean;
  restoredFrom: string;
  detectedFormat: string;
  safetyBackupPath: string;
  message: string;
}

interface BackupRestorePageProps {
  initialLogs?: BackupLogRow[];
  onRefreshLogs?: () => Promise<BackupLogRow[]>;
  onRestoreSuccess?: () => Promise<void> | void;
}

async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke: <R>(c: string, a?: Record<string, unknown>) => Promise<R>;
    };
  }).__TAURI_INTERNALS__;

  if (!internals?.invoke) {
    throw new Error(
      "أوامر النسخ الاحتياطي والاستعادة تتطلب تشغيل تطبيق سطح المكتب Tauri."
    );
  }
  return internals.invoke<T>(cmd, args);
}

export function BackupRestorePage({
  initialLogs = [],
  onRefreshLogs,
  onRestoreSuccess,
}: BackupRestorePageProps) {
  const [logs, setLogs] = useState<BackupLogRow[]>(initialLogs);
  const [selectedFilePath, setSelectedFilePath] = useState("");
  const [confirmText, setConfirmText] = useState("");
  const [busy, setBusy] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleBrowseBackupFile = async () => {
    setBrowsing(true);
    setErrorMsg(null);
    try {
      const picked = await invokeTauri<string | null>("pick_backup_file");
      if (picked && picked.trim()) {
        setSelectedFilePath(picked.trim());
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBrowsing(false);
    }
  };

  const handleCreateBackup = async () => {
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await invokeTauri<BackupResult>("create_database_backup", {
        backupType: "manual",
      });
      setStatusMsg(`${res.message} — المسار: ${res.filePath}`);
      if (onRefreshLogs) {
        setLogs(await onRefreshLogs());
      }
      await onRestoreSuccess?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (!selectedFilePath.trim()) {
      return setErrorMsg("يرجى تحديد مسار ملف النسخة الاحتياطية (.sql أو .dump) أولاً.");
    }
    if (confirmText.trim() !== "استعادة") {
      return setErrorMsg('للتأكيد المزدوج، اكتب كلمة "استعادة" في خانة التأكيد قبل المتابعة.');
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await invokeTauri<RestoreBackupResult>(
        "restore_database_backup",
        {
          request: {
            filePath: selectedFilePath.trim(),
            confirmed: true,
          },
        }
      );
      setStatusMsg(
        `${res.message} | الصيغة: ${res.detectedFormat} | نسخة الأمان المسبقة: ${res.safetyBackupPath}`
      );
      setConfirmText("");
      if (onRefreshLogs) {
        setLogs(await onRefreshLogs());
      }
      await onRestoreSuccess?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* الرأس وزر النسخ الفوري */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            إدارة النسخ الاحتياطي والاستعادة الآمنة
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            يتم أخذ نسخة أمان مسبقة (pre_restore_safety) تلقائياً قبل أي استعادة لحماية بيانات المحل.
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={handleCreateBackup}
          className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-extrabold text-white shadow hover:bg-emerald-700 disabled:opacity-60"
        >
          <DatabaseBackup className="h-4 w-4" />
          <span>{busy ? "جاري التنفيذ..." : "إنشاء نسخة احتياطية فورية"}</span>
        </button>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* قسم الاستعادة الآمنة مع التأكيد المزدوج */}
      <div className="space-y-4 rounded-2xl border border-amber-300 bg-amber-50/40 p-5 shadow-sm dark:border-amber-800/60 dark:bg-amber-950/20">
        <div className="flex items-center gap-2 font-extrabold text-amber-900 dark:text-amber-300">
          <AlertTriangle className="h-5 w-5" />
          <span>استعادة نسخة احتياطية (تأكيد مزدوج إلزامي)</span>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="md:col-span-2">
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              مسار ملف النسخة (.sql أو .dump) — أو اختر نسخة من الجدول أدناه
            </label>
            <div className="mt-1 flex gap-2">
              <input
                type="text"
                value={selectedFilePath}
                onChange={(e) => setSelectedFilePath(e.target.value)}
                placeholder="./backups/tars_pos_backup_YYYYMMDD_HHMMSS.sql"
                className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
              />
              <button
                type="button"
                disabled={busy || browsing}
                onClick={handleBrowseBackupFile}
                title="تصفح واختيار ملف النسخة الاحتياطية (.sql أو .dump)"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-400 bg-amber-100/80 px-4 py-2 text-xs font-extrabold text-amber-950 shadow-sm transition hover:bg-amber-200 disabled:opacity-50 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100 dark:hover:bg-amber-900/70"
              >
                <FolderOpen className="h-4 w-4" />
                <span>{browsing ? "جاري الفتح..." : "تصفح"}</span>
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-bold text-slate-600 dark:text-slate-300">
              اكتب كلمة &quot;استعادة&quot; للتأكيد:
            </label>
            <input
              type="text"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder="استعادة"
              className="mt-1 w-full rounded-xl border border-amber-400 bg-white px-3 py-2 text-sm font-bold dark:border-amber-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            disabled={busy || confirmText.trim() !== "استعادة" || !selectedFilePath.trim()}
            onClick={handleRestore}
            className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-extrabold text-white shadow hover:bg-rose-700 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            <span>تنفيذ الاستعادة الآمنة الآن</span>
          </button>
        </div>
      </div>

      {/* جدول سجل النسخ الاحتياطية (backup_logs) */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 font-extrabold">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <span>سجل النسخ الاحتياطية (backup_logs)</span>
        </div>

        {logs.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            لا توجد سجلات نسخ احتياطي معروضة حالياً.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 dark:border-slate-800">
                  <th className="py-2">المسار</th>
                  <th className="py-2">الأداة</th>
                  <th className="py-2">الحجم</th>
                  <th className="py-2">الحالة</th>
                  <th className="py-2">إجراء</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="border-b border-slate-100 dark:border-slate-800/50">
                    <td className="py-2 font-mono">{log.filePath}</td>
                    <td className="py-2 font-mono">{log.engine}</td>
                    <td className="py-2 font-mono">{log.fileSizeBytes} B</td>
                    <td className="py-2 font-bold">{log.status}</td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => setSelectedFilePath(log.filePath)}
                        className="rounded-lg bg-slate-100 px-2.5 py-1 font-bold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                      >
                        تحديد للاستعادة
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default BackupRestorePage;
