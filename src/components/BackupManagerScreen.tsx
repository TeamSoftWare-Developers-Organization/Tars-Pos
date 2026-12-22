import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Database,
  HardDriveDownload,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import type { BackupLogDto, BackupProfileDto } from "../tauri-types";
import {
  deleteBackupProfile,
  getBackupLogs,
  listBackupProfiles,
  runProfileBackup,
  saveBackupProfile,
} from "../services/tauriApi";

export const BackupManagerScreen: React.FC = () => {
  const [profiles, setProfiles] = useState<BackupProfileDto[]>([]);
  const [logs, setLogs] = useState<BackupLogDto[]>([]);
  const [name, setName] = useState("");
  const [dbType, setDbType] = useState<"postgresql" | "sqlite" | "mysql">(
    "postgresql"
  );
  const [host, setHost] = useState("127.0.0.1");
  const [port, setPort] = useState("5432");
  const [databaseName, setDatabaseName] = useState("tars_pos_db");
  const [username, setUsername] = useState("tars_user");
  const [password, setPassword] = useState("");
  const [sqliteFilePath, setSqliteFilePath] = useState("");
  const [backupDir, setBackupDir] = useState("./backups");
  const [isDefault, setIsDefault] = useState(false);

  const [runningId, setRunningId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [p, l] = await Promise.all([listBackupProfiles(), getBackupLogs()]);
      setProfiles(p);
      setLogs(l);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!successMsg) return;
    const timer = window.setTimeout(() => {
      setSuccessMsg(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [successMsg]);

  const handleDbTypeChange = (type: "postgresql" | "sqlite" | "mysql") => {
    setDbType(type);
    if (type === "postgresql") setPort("5432");
    if (type === "mysql") setPort("3306");
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    try {
      await saveBackupProfile({
        name,
        dbType,
        host: dbType === "sqlite" ? null : host,
        port: dbType === "sqlite" ? null : Number(port || 0) || null,
        databaseName: dbType === "sqlite" ? null : databaseName,
        username: dbType === "sqlite" ? null : username,
        password: dbType === "sqlite" ? null : password || null,
        sqliteFilePath: dbType === "sqlite" ? sqliteFilePath : null,
        backupDir,
        isDefault,
      });
      setName("");
      setPassword("");
      setSuccessMsg("تم حفظ إعداد النسخ الاحتياطي بنجاح.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleRunBackup = async (profileId: number) => {
    setError(null);
    setSuccessMsg(null);
    setRunningId(profileId);
    try {
      const res = await runProfileBackup(profileId);
      setSuccessMsg(`${res.message} (${res.filePath})`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      await loadAll();
    } finally {
      setRunningId(null);
    }
  };

  const handleDelete = async (profileId: number) => {
    setError(null);
    try {
      await deleteBackupProfile(profileId);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      {successMsg && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>{successMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMsg(null)}
            aria-label="إغلاق التنبيه"
            className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Add Backup Profile Form */}
        <form
          onSubmit={handleSaveProfile}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
        >
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3 font-bold text-slate-900 dark:border-slate-800 dark:text-white">
            <Database className="h-5 w-5 text-amber-600" />
            <span>تعريف قاعدة بيانات للنسخ الاحتياطي</span>
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
              اسم البروفايل *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: قاعدة بيانات الفرع الرئيسي"
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
              نوع قاعدة البيانات
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: "postgresql", label: "PostgreSQL" },
                { id: "sqlite", label: "SQLite" },
                { id: "mysql", label: "MySQL" },
              ].map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() =>
                    handleDbTypeChange(
                      item.id as "postgresql" | "sqlite" | "mysql"
                    )
                  }
                  className={`rounded-xl border py-2.5 text-xs font-bold ${
                    dbType === item.id
                      ? "border-amber-600 bg-amber-600 text-white"
                      : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {dbType === "sqlite" ? (
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                مسار ملف قاعدة البيانات (SQLite File Path) *
              </label>
              <input
                type="text"
                required
                value={sqliteFilePath}
                onChange={(e) => setSqliteFilePath(e.target.value)}
                placeholder="C:\data\tars_local.db"
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  المضيف (Host)
                </label>
                <input
                  type="text"
                  value={host}
                  onChange={(e) => setHost(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  المنفذ (Port)
                </label>
                <input
                  type="number"
                  value={port}
                  onChange={(e) => setPort(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  اسم القاعدة
                </label>
                <input
                  type="text"
                  value={databaseName}
                  onChange={(e) => setDatabaseName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  المستخدم
                </label>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="col-span-2">
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  كلمة المرور (اختياري)
                </label>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
              مجلد حفظ النسخ الاحتياطي
            </label>
            <input
              type="text"
              value={backupDir}
              onChange={(e) => setBackupDir(e.target.value)}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
          </div>

          <label className="flex items-center gap-2 text-xs font-bold text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              checked={isDefault}
              onChange={(e) => setIsDefault(e.target.checked)}
              className="h-4 w-4 accent-amber-600"
            />
            <span>تعيين كبروفايل افتراضي</span>
          </label>

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-3 text-sm font-bold text-white shadow hover:bg-amber-700"
          >
            <Plus className="h-4 w-4" />
            <span>حفظ إعداد النسخ الاحتياطي</span>
          </button>
        </form>

        {/* Profiles & Logs */}
        <div className="space-y-5 lg:col-span-7">
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 border-b border-slate-200 pb-3 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-white">
              إعدادات قواعد البيانات المعرّفة
            </h3>
            {profiles.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">
                لا توجد إعدادات نسخ احتياطي محفوظة بعد.
              </p>
            ) : (
              <div className="space-y-3">
                {profiles.map((p) => (
                  <div
                    key={p.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-800 dark:bg-slate-800/60"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900 dark:text-white">
                          {p.name}
                        </span>
                        <span className="rounded-md bg-sky-100 px-2 py-0.5 text-[11px] font-bold uppercase text-sky-800 dark:bg-sky-950/60 dark:text-sky-300">
                          {p.dbType}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                        {p.dbType === "sqlite"
                          ? p.sqliteFilePath
                          : `${p.host || "localhost"}:${p.port || "-"} / ${p.databaseName || "-"}`}{" "}
                        • الحفظ في: {p.backupDir}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={runningId === p.id}
                        onClick={() => handleRunBackup(p.id)}
                        className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
                      >
                        <HardDriveDownload className="h-4 w-4" />
                        <span>
                          {runningId === p.id ? "جاري النسخ..." : "نسخ فوري"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(p.id)}
                        className="rounded-xl p-2.5 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 border-b border-slate-200 pb-3 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-white">
              سجل آخر عمليات النسخ الاحتياطي
            </h3>
            {logs.length === 0 ? (
              <p className="py-6 text-center text-sm text-slate-400">
                لا توجد عمليات نسخ احتياطي مسجلة بعد.
              </p>
            ) : (
              <div className="max-h-64 space-y-2 overflow-y-auto">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-bold text-slate-900 dark:text-white">
                        [{log.engine}] {log.filePath}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400">
                        {log.message}
                      </p>
                    </div>
                    <span
                      className={`mr-2 rounded-lg px-2.5 py-1 font-bold ${
                        log.status === "success"
                          ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                          : "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                      }`}
                    >
                      {log.status === "success" ? "ناجح" : "فشل"}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
