import React, { useState } from "react";
import {
  CheckCircle2,
  DownloadCloud,
  FolderCog,
  Percent,
  Save,
  Settings,
  Store,
} from "lucide-react";
import type { OpenShiftDto } from "../tauri-types";
import {
  DEFAULT_SYSTEM_SETTINGS,
  type TarsSystemSettings,
} from "../services/settings.service";
import { UpdateCenterPanel } from "../components/UpdateCenterPanel";

interface SystemSettingsPageProps {
  initialSettings?: TarsSystemSettings;
  openShift?: OpenShiftDto | null;
  onSaveSettings?: (settings: TarsSystemSettings) => Promise<TarsSystemSettings>;
  onSettingsUpdated?: (settings: TarsSystemSettings) => void;
}

export function SystemSettingsPage({
  initialSettings = DEFAULT_SYSTEM_SETTINGS,
  openShift,
  onSaveSettings,
  onSettingsUpdated,
}: SystemSettingsPageProps) {
  const [activeTab, setActiveTab] = useState<"general" | "updates">("general");
  const [shopName, setShopName] = useState(initialSettings.shopName);
  const [backupDir, setBackupDir] = useState(initialSettings.backupDir);
  const [targetMargin, setTargetMargin] = useState(
    initialSettings.targetProfitMarginPercent
  );
  const [maxCreditRatio, setMaxCreditRatio] = useState(
    initialSettings.maxCreditRatio
  );

  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    setErrorMsg(null);

    try {
      const payload: TarsSystemSettings = {
        shopName: shopName.trim() || DEFAULT_SYSTEM_SETTINGS.shopName,
        backupDir: backupDir.trim() || DEFAULT_SYSTEM_SETTINGS.backupDir,
        targetProfitMarginPercent: targetMargin.trim() || "30",
        maxCreditRatio: maxCreditRatio.trim() || "30",
      };

      const saved = onSaveSettings ? await onSaveSettings(payload) : payload;
      onSettingsUpdated?.(saved);
      setStatusMsg(
        `تم حفظ إعدادات النظام بنجاح (هامش الربح: ${saved.targetProfitMarginPercent}% | سقف الآجل: ${saved.maxCreditRatio}%).`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            إعدادات النظام (Tars POS)
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            تُحفظ الإعدادات في جدول system_settings وتنعكس مباشرةً على تدقيق Rust، محرك Python (30%)، وواجهة المبيعات.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("general")}
            className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
              activeTab === "general"
                ? "bg-amber-600 text-white shadow"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            <Settings className="h-4 w-4" />
            <span>الإعدادات العامة</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("updates")}
            className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
              activeTab === "updates"
                ? "bg-amber-600 text-white shadow"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            <DownloadCloud className="h-4 w-4" />
            <span>مركز التحديثات</span>
          </button>
        </div>
      </div>

      {activeTab === "updates" ? (
        <UpdateCenterPanel openShift={openShift} />
      ) : (
        <form onSubmit={handleSubmit} className="space-y-6">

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

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* بيانات المحل ومسار النسخ */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
            <Store className="h-5 w-5 text-amber-600" />
            <span>هوية المحل والنسخ الاحتياطي</span>
          </div>

          <label className="block text-sm">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              اسم المحل (shop_name)
            </span>
            <input
              type="text"
              required
              value={shopName}
              onChange={(e) => setShopName(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="block text-sm">
            <span className="flex items-center gap-1 font-semibold text-slate-700 dark:text-slate-200">
              <FolderCog className="h-4 w-4 text-slate-400" />
              <span>مسار مجلد النسخ الاحتياطي (backup_dir)</span>
            </span>
            <input
              type="text"
              required
              value={backupDir}
              onChange={(e) => setBackupDir(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-xs dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        </div>

        {/* معايير نسبة 30% */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
            <Percent className="h-5 w-5 text-indigo-600" />
            <span>معايير الربحية وسقف الآجل (قاعدة 30%)</span>
          </div>

          <label className="block text-sm">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              نسبة هامش الربح المستهدفة % (target_profit_margin_percent)
            </span>
            <input
              type="number"
              step="0.5"
              min="0"
              max="100"
              required
              value={targetMargin}
              onChange={(e) => setTargetMargin(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
            />
          </label>

          <label className="block text-sm">
            <span className="font-semibold text-slate-700 dark:text-slate-200">
              الحد الأقصى لنسبة الآجل % (max_credit_ratio)
            </span>
            <input
              type="number"
              step="0.5"
              min="0"
              max="100"
              required
              value={maxCreditRatio}
              onChange={(e) => setMaxCreditRatio(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        </div>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-extrabold text-white shadow hover:bg-amber-700 disabled:opacity-60"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? "جاري الحفظ..." : "حفظ الإعدادات وتطبيقها فوراً"}</span>
        </button>
      </div>
        </form>
      )}
    </div>
  );
}

export default SystemSettingsPage;
