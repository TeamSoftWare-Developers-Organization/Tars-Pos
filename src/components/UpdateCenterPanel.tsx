import React, { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import packageJson from "../../package.json";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  DownloadCloud,
  Github,
  RefreshCw,
  RotateCw,
  ShieldAlert,
} from "lucide-react";
import type {
  GitUpdateSummary,
  OpenShiftDto,
  UpdateCheckResult,
  UpdateProgressPayload,
} from "../tauri-types";
import {
  checkForUpdates,
  checkGitUpdates,
  downloadAndInstallUpdate,
  getPosBootstrapData,
  onUpdateProgress,
  restartApp,
} from "../services/tauriApi";

interface UpdateCenterPanelProps {
  openShift?: OpenShiftDto | null;
  onNavigateToDailyClosing?: () => void;
}

export const UpdateCenterPanel: React.FC<UpdateCenterPanelProps> = ({
  openShift,
  onNavigateToDailyClosing,
}) => {
  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [installedReady, setInstalledReady] = useState(false);
  const [autoRestart, setAutoRestart] = useState(true);
  const [confirmOpenShiftRestart, setConfirmOpenShiftRestart] = useState(false);
  const [checkResult, setCheckResult] = useState<UpdateCheckResult | null>(
    null
  );
  const [gitUpdate, setGitUpdate] = useState<GitUpdateSummary | null>(null);
  const [progress, setProgress] = useState<UpdateProgressPayload | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [liveOpenShift, setLiveOpenShift] = useState<OpenShiftDto | null>(
    openShift ?? null
  );
  const [liveDailyHasActivity, setLiveDailyHasActivity] = useState<boolean>(false);
  const [liveDailySalesCount, setLiveDailySalesCount] = useState<number>(0);
  const [liveDailyTotalSales, setLiveDailyTotalSales] = useState<string>("0.00");
  const [checkingDaily, setCheckingDaily] = useState(false);

  const checkLiveDailySnapshot = async () => {
    const isTauri =
      typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
    if (!isTauri) {
      return {
        hasActivity: false,
        salesCount: 0,
        totalSales: "0.00",
        status: liveOpenShift?.status ?? "closed",
        dailyClosingId: liveOpenShift?.id ?? null,
      };
    }

    const snapshot = await invoke<{
      dailyClosingId: number | null;
      status: string;
      cashIn: string;
      cashOut: string;
      expectedTransfer: string;
      expectedCredit: string;
      totalSalesAmount: string;
      sales: unknown[];
    }>("get_active_daily_closing_snapshot");

    const hasActivity =
      snapshot.status === "open" &&
      (snapshot.sales.length > 0 ||
        Math.abs(Number.parseFloat(snapshot.cashIn || "0")) >= 0.005 ||
        Math.abs(Number.parseFloat(snapshot.cashOut || "0")) >= 0.005 ||
        Math.abs(Number.parseFloat(snapshot.expectedTransfer || "0")) >= 0.005 ||
        Math.abs(Number.parseFloat(snapshot.expectedCredit || "0")) >= 0.005 ||
        Math.abs(Number.parseFloat(snapshot.totalSalesAmount || "0")) >= 0.005);

    setLiveDailyHasActivity(hasActivity);
    setLiveDailySalesCount(snapshot.sales.length);
    setLiveDailyTotalSales(snapshot.totalSalesAmount || "0.00");

    return {
      hasActivity,
      salesCount: snapshot.sales.length,
      totalSales: snapshot.totalSalesAmount || "0.00",
      status: snapshot.status,
      dailyClosingId: snapshot.dailyClosingId,
    };
  };

  useEffect(() => {
    setLiveOpenShift(openShift ?? null);
    void checkLiveDailySnapshot().catch(() => {});
  }, [openShift]);

  const hasOpenShift = liveOpenShift?.status === "open" && liveDailyHasActivity;

  const handleVerifyDailyStatus = async () => {
    setCheckingDaily(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const [data, snap] = await Promise.all([
        getPosBootstrapData(),
        checkLiveDailySnapshot(),
      ]);
      const latest = data.openShift ?? null;
      setLiveOpenShift(latest);
      if (latest?.status === "open" && snap.hasActivity) {
        setStatusMessage(
          `تم التحقق من قاعدة البيانات: توجد فعلاً يومية مفتوحة (#${snap.dailyClosingId ?? latest.id}) تحتوي على ${snap.salesCount} عملية بيع (إجمالي ${snap.totalSales}) لم يتم إغلاقها بعد.`
        );
      } else {
        setConfirmOpenShiftRestart(false);
        setStatusMessage(
          "تم التحقق من قاعدة البيانات: لا توجد أي يومية مفتوحة تحتوي على عمليات بيع أو حركة مالية (اليومية فارغة أو مغلقة)، يمكنك التحديث بأمان."
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingDaily(false);
    }
  };

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    onUpdateProgress((payload) => {
      setProgress(payload);
    }).then((fn) => {
      unlisten = fn;
    });
    checkGitUpdates()
      .then((res) => setGitUpdate(res))
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const handleCheckUpdates = async () => {
    setChecking(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const [res, gitRes] = await Promise.all([
        checkForUpdates(),
        checkGitUpdates().catch(() => null),
      ]);
      setCheckResult(res);
      if (gitRes) setGitUpdate(gitRes);
      if (!res.updateAvailable && !(gitRes?.updateAvailable)) {
        setStatusMessage(
          `أنت تستخدم أحدث إصدار متاح (${res.currentVersion}).`
        );
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setChecking(false);
    }
  };

  const handleInstallUpdate = async () => {
    if (hasOpenShift && !confirmOpenShiftRestart) {
      setErrorMessage(
        "توجد يومية مفتوحة حالياً. يرجى تأكيد الإقرار قبل التثبيت وإعادة التشغيل لتجنب فقدان أي إدخال غير محفوظ."
      );
      return;
    }

    setInstalling(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const msg = await downloadAndInstallUpdate(autoRestart);
      setStatusMessage(msg);
      setInstalledReady(true);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    } finally {
      setInstalling(false);
    }
  };

  const handleManualRestart = async () => {
    if (hasOpenShift && !confirmOpenShiftRestart) {
      setErrorMessage(
        "توجد يومية مفتوحة حالياً. يرجى تأكيد الإقرار قبل إعادة التشغيل."
      );
      return;
    }
    try {
      await restartApp();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* Header & Current Version */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-sky-100 text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
            <Github className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
              مركز التحديثات (Update Center)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              المصدر: GitHub Releases (TeamSoftWare-Developers-Organization/Tars-Pos) • الإصدار الحالي:{" "}
              <strong className="font-mono text-slate-800 dark:text-slate-200">
                v{checkResult?.currentVersion ?? packageJson.version}
              </strong>
            </p>
            <p className="mt-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300">
              نوع الإصدار: إصدار سطح المكتب المستقر — تَرس للزيوت والفلاتر (Desktop Production Build)
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={checking || installing}
          onClick={handleCheckUpdates}
          className="flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3.5 text-sm font-bold text-white shadow transition hover:bg-amber-700 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${checking ? "animate-spin" : ""}`} />
          <span>{checking ? "جاري الفحص..." : "فحص التحديثات الآن"}</span>
        </button>
      </div>

      {/* Open Daily Session Guard Warning */}
      {hasOpenShift && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
            <div className="flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold">
                  تنبيه حماية اليومية: توجد يومية مفتوحة حالياً (#{liveOpenShift?.id}) — {liveDailySalesCount} عملية بيع (إجمالي {liveDailyTotalSales})
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={checkingDaily || installing}
                    onClick={handleVerifyDailyStatus}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-white px-3 py-1.5 text-xs font-extrabold text-amber-900 shadow-sm transition hover:bg-amber-100 disabled:opacity-50 dark:border-amber-700 dark:bg-slate-900 dark:text-amber-200 dark:hover:bg-amber-900/50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${checkingDaily ? "animate-spin" : ""}`} />
                    <span>{checkingDaily ? "جاري التحقق..." : "التحقق من حالة اليومية"}</span>
                  </button>
                  {onNavigateToDailyClosing && (
                    <button
                      type="button"
                      disabled={installing}
                      onClick={onNavigateToDailyClosing}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-extrabold text-white shadow-sm transition hover:bg-amber-700 disabled:opacity-50"
                    >
                      <span>الانتقال إلى إغلاق اليومية</span>
                      <ArrowLeft className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <p className="text-xs">
                يُنصح بإغلاق اليومية أو التأكد من حفظ جميع الفواتير وسندات القبض قبل تثبيت التحديث وإعادة تشغيل التطبيق لتفادي فقدان أي إدخال غير محفوظ.
              </p>
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-xs font-bold">
                <input
                  type="checkbox"
                  checked={confirmOpenShiftRestart}
                  onChange={(e) => setConfirmOpenShiftRestart(e.target.checked)}
                  className="h-4 w-4 accent-amber-600"
                />
                <span>
                  أقرّ بأنني حفظت جميع العمليات المالية وأوافق على إعادة تشغيل التطبيق عند التحديث
                </span>
              </label>
            </div>
          </div>
        </div>
      )}

      {statusMessage && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {errorMessage && (
        <div className="flex items-center gap-2 rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {/* Available Git Updates (Fetched without auto-merge) */}
      {gitUpdate?.updateAvailable && (
        <div className="space-y-3 rounded-2xl border border-amber-200 bg-white p-5 shadow-sm dark:border-amber-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <span className="rounded-lg bg-amber-100 px-2.5 py-1 text-xs font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                {gitUpdate.status}
              </span>
              <span className="text-sm font-extrabold text-slate-900 dark:text-white">
                تحديثات واردة من المستودع ({gitUpdate.branch}) — {gitUpdate.pendingCount} تحديثات بانتظار الموافقة
              </span>
            </div>
            {gitUpdate.latestRef && (
              <span className="rounded-lg bg-slate-100 px-3 py-1 font-mono text-xs font-bold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                {gitUpdate.latestRef}
              </span>
            )}
          </div>
          <div className="max-h-44 space-y-1.5 overflow-y-auto rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
            {gitUpdate.commits.map((c) => (
              <div
                key={c.hash}
                className="flex items-start justify-between gap-3 border-b border-slate-200/70 pb-1.5 last:border-b-0 last:pb-0 dark:border-slate-700/60"
              >
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  <code className="ml-2 rounded bg-slate-200 px-1.5 py-0.5 font-mono text-[11px] text-slate-800 dark:bg-slate-700 dark:text-slate-200">
                    {c.hash}
                  </code>
                  {c.message}
                </span>
                <span className="shrink-0 font-mono text-[11px] text-slate-500">
                  {c.date.slice(0, 10)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Available Update Details */}
      {checkResult?.updateAvailable && (
        <div className="space-y-4 rounded-2xl border border-sky-200 bg-white p-6 shadow-sm dark:border-sky-900/60 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3 dark:border-slate-800">
            <div>
              <span className="rounded-lg bg-emerald-100 px-2.5 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                تحديث جديد متاح
              </span>
              <h4 className="mt-2 text-xl font-extrabold text-slate-900 dark:text-white">
                الإصدار v{checkResult.latestVersion}
              </h4>
              {checkResult.date && (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  تاريخ الإصدار: {checkResult.date}
                </p>
              )}
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-800">
              <input
                type="checkbox"
                checked={autoRestart}
                onChange={(e) => setAutoRestart(e.target.checked)}
                className="h-4 w-4 accent-sky-600"
              />
              <span>إعادة التشغيل التلقائي بعد التثبيت</span>
            </label>
          </div>

          <div className="rounded-xl bg-slate-50 p-4 text-sm text-slate-700 dark:bg-slate-800/60 dark:text-slate-300">
            <p className="mb-1 text-xs font-bold text-slate-500 dark:text-slate-400">
              ملاحظات الإصدار (Release Notes):
            </p>
            <p className="whitespace-pre-wrap leading-relaxed">
              {checkResult.notes || "تحسينات عامة وإصلاحات في الأداء والاستقرار."}
            </p>
          </div>

          {/* Progress Bar */}
          {progress && (installing || progress.stage === "completed") && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs font-bold text-slate-600 dark:text-slate-300">
                <span>
                  {progress.stage === "downloading"
                    ? "جاري تحميل التحديث..."
                    : progress.stage === "installing"
                      ? "جاري تثبيت التحديث..."
                      : "اكتمل التثبيت"}
                </span>
                <span>{progress.percent.toFixed(0)}%</span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full rounded-full bg-sky-600 transition-all"
                  style={{ width: `${Math.min(100, progress.percent)}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap justify-end gap-3 pt-2">
            {!installedReady ? (
              <button
                type="button"
                disabled={installing}
                onClick={handleInstallUpdate}
                className="flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg transition hover:bg-emerald-700 disabled:opacity-50"
              >
                <DownloadCloud className="h-5 w-5" />
                <span>
                  {installing
                    ? "جاري التحميل والتثبيت..."
                    : autoRestart
                      ? "تثبيت وإعادة التشغيل"
                      : "تحميل وتثبيت التحديث"}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleManualRestart}
                className="flex items-center gap-2 rounded-xl bg-sky-600 px-6 py-3.5 text-sm font-bold text-white shadow-lg transition hover:bg-sky-700"
              >
                <RotateCw className="h-5 w-5" />
                <span>إعادة تشغيل التطبيق الآن</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
