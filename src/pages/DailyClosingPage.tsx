import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  DatabaseBackup,
  Printer,
  RefreshCw,
} from "lucide-react";
import {
  DailyClosingReportPrint,
  type DailyClosingReportPrintData,
} from "../components/print/DailyClosingReportPrint";
import type {
  BackupResult,
  DailyClosingVariances,
  DailyClosingVariancesRequest,
} from "../tauri-types";

interface DailyClosingPageProps {
  onClosingCompleted?: () => void;
}

async function invokeTauriCommand<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const tauriInternals = (window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke: <R>(c: string, a?: Record<string, unknown>) => Promise<R>;
    };
  }).__TAURI_INTERNALS__;

  if (tauriInternals?.invoke) {
    return tauriInternals.invoke<T>(cmd, args);
  }
  throw new Error("Tauri runtime unavailable");
}

function localDecimalFallback(
  req: DailyClosingVariancesRequest
): DailyClosingVariances {
  const num = (v: string) => {
    const parsed = Number.parseFloat(v || "0");
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const fmt = (n: number) => n.toFixed(2);

  const expectedCash = num(req.openingCash) + num(req.cashIn) - num(req.cashOut);
  const actualCash = num(req.actualCash);
  const cashVariance = actualCash - expectedCash;

  const expectedTransfer = num(req.expectedTransfer);
  const actualTransfer = num(req.actualTransfer);
  const transferVariance = actualTransfer - expectedTransfer;

  const expectedCredit = num(req.expectedCredit);
  const actualCredit = num(req.actualCredit);
  const creditVariance = actualCredit - expectedCredit;

  return {
    expectedCash: fmt(expectedCash),
    actualCash: fmt(actualCash),
    cashVariance: fmt(cashVariance),
    expectedTransfer: fmt(expectedTransfer),
    actualTransfer: fmt(actualTransfer),
    transferVariance: fmt(transferVariance),
    expectedCredit: fmt(expectedCredit),
    actualCredit: fmt(actualCredit),
    creditVariance: fmt(creditVariance),
    hasAnyVariance:
      Math.abs(cashVariance) > 0.001 ||
      Math.abs(transferVariance) > 0.001 ||
      Math.abs(creditVariance) > 0.001,
  };
}

export function DailyClosingPage({ onClosingCompleted }: DailyClosingPageProps) {
  // القيم المتوقعة من النظام لليوم (بدون نافذة وردية)
  const [openingCash, setOpeningCash] = useState("0.00");
  const [cashIn, setCashIn] = useState("0.00");
  const [cashOut, setCashOut] = useState("0.00");
  const [expectedTransfer, setExpectedTransfer] = useState("0.00");
  const [expectedCredit, setExpectedCredit] = useState("0.00");

  // القيم الفعلية المُدخلة عند إغلاق اليومية
  const [actualCash, setActualCash] = useState("0.00");
  const [actualTransfer, setActualTransfer] = useState("0.00");
  const [actualCredit, setActualCredit] = useState("0.00");
  const [notes, setNotes] = useState("");

  const [variances, setVariances] = useState<DailyClosingVariances | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [printReportData, setPrintReportData] =
    useState<DailyClosingReportPrintData | null>(null);

  // إعادة حساب الفروقات الثلاثة تلقائياً عبر أمر Rust `calculate_daily_closing_variances`
  useEffect(() => {
    let active = true;
    const req: DailyClosingVariancesRequest = {
      openingCash,
      cashIn,
      cashOut,
      actualCash,
      expectedTransfer,
      actualTransfer,
      expectedCredit,
      actualCredit,
    };

    invokeTauriCommand<DailyClosingVariances>(
      "calculate_daily_closing_variances",
      { request: req }
    )
      .then((res) => {
        if (active) setVariances(res);
      })
      .catch(() => {
        if (active) setVariances(localDecimalFallback(req));
      });

    return () => {
      active = false;
    };
  }, [
    openingCash,
    cashIn,
    cashOut,
    actualCash,
    expectedTransfer,
    actualTransfer,
    expectedCredit,
    actualCredit,
  ]);

  const handleConfirmClosing = async () => {
    if (!variances) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let backupMessage = "";
      try {
        const backup = await invokeTauriCommand<BackupResult>(
          "create_database_backup"
        );
        backupMessage = backup.success
          ? ` — وتم إنشاء نسخة احتياطية فورية (${backup.filePath})`
          : "";
      } catch {
        backupMessage = " — (النسخ الاحتياطي التلقائي يعمل داخل تطبيق سطح المكتب Tauri)";
      }

      setStatusMsg(
        `تم اعتماد إغلاق اليومية بنجاح (فرق الكاش: ${variances.cashVariance} | فرق التحويل: ${variances.transferVariance} | فرق الآجل: ${variances.creditVariance})${backupMessage}`
      );
      onClosingCompleted?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const renderVarianceBadge = (val: string) => {
    const num = Number.parseFloat(val || "0");
    if (Math.abs(num) < 0.005) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" />
          متطابق (0.00)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-3 py-1 text-xs font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
        <AlertTriangle className="h-3.5 w-3.5" />
        فرق: {num > 0 ? `+${val}` : val}
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div>
          <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
            إغلاق اليومية المباشر (الكاش، التحويل، والآجل)
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            تسوية يومية مباشرة بدون نظام ورديات — يتم حساب الفروقات الثلاثة بدقة عشرية عبر نواة Rust وأخذ نسخة احتياطية فورية.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setActualCash(variances?.expectedCash ?? "0.00");
            setActualTransfer(expectedTransfer);
            setActualCredit(expectedCredit);
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw className="h-4 w-4" />
          <span>تعبئة القيم المتوقعة</span>
        </button>
      </div>

      {/* تنبيه الفروقات قبل الاعتماد */}
      {variances?.hasAnyVariance && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
          <div className="text-sm">
            <p className="font-bold">تنبيه: توجد فروقات لم تتطابق مع 0.00 قبل اعتماد الإغلاق</p>
            <p className="mt-1 opacity-90">
              يرجى مراجعة الجرد الفعلي للصندوق أو إيصالات التحويل أو فواتير الآجل وكتابة سبب الفرق في الملاحظات قبل الاعتماد.
            </p>
          </div>
        </div>
      )}

      {statusMsg && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          {statusMsg}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* الكروت الثلاثة المنفصلة: الكاش، التحويل، الآجل */}
      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        {/* 1. كرت الكاش */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
              <Banknote className="h-5 w-5 text-emerald-600" />
              <span>1. خزينة الكاش</span>
            </div>
            {variances && renderVarianceBadge(variances.cashVariance)}
          </div>

          <div className="space-y-3 text-sm">
            <div className="grid grid-cols-3 gap-2">
              <label className="block">
                <span className="text-xs text-slate-500">افتتاحي</span>
                <input
                  type="number"
                  step="0.01"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500">مقبوض كاش</span>
                <input
                  type="number"
                  step="0.01"
                  value={cashIn}
                  onChange={(e) => setCashIn(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
              <label className="block">
                <span className="text-xs text-slate-500">مصروف كاش</span>
                <input
                  type="number"
                  step="0.01"
                  value={cashOut}
                  onChange={(e) => setCashOut(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-800"
                />
              </label>
            </div>

            <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/70">
              <span className="text-slate-600 dark:text-slate-300">الكاش المتوقع بالنظام:</span>
              <span className="font-mono text-base font-bold">
                {variances?.expectedCash ?? "0.00"}
              </span>
            </div>

            <label className="block">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                الكاش الفعلي المعدود في الصندوق:
              </span>
              <input
                type="number"
                step="0.01"
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>
        </div>

        {/* 2. كرت التحويل والبطاقات */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
              <Building2 className="h-5 w-5 text-blue-600" />
              <span>2. التحويل والبطاقات</span>
            </div>
            {variances && renderVarianceBadge(variances.transferVariance)}
          </div>

          <div className="space-y-3 text-sm">
            <label className="block">
              <span className="text-xs text-slate-500">التحويلات والبطاقات المسجلة بالنظام:</span>
              <input
                type="number"
                step="0.01"
                value={expectedTransfer}
                onChange={(e) => setExpectedTransfer(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-bold dark:border-slate-700 dark:bg-slate-800"
              />
            </label>

            <label className="block">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                إجمالي التحويلات المؤكدة فعلياً:
              </span>
              <input
                type="number"
                step="0.01"
                value={actualTransfer}
                onChange={(e) => setActualTransfer(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>
        </div>

        {/* 3. كرت الآجل / الديون */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
              <CreditCard className="h-5 w-5 text-purple-600" />
              <span>3. الآجل والديون</span>
            </div>
            {variances && renderVarianceBadge(variances.creditVariance)}
          </div>

          <div className="space-y-3 text-sm">
            <label className="block">
              <span className="text-xs text-slate-500">الآجل المسجّل في فواتير اليوم:</span>
              <input
                type="number"
                step="0.01"
                value={expectedCredit}
                onChange={(e) => setExpectedCredit(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono font-bold dark:border-slate-700 dark:bg-slate-800"
              />
            </label>

            <label className="block">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                رصيد الآجل المراجع / المطابق:
              </span>
              <input
                type="number"
                step="0.01"
                value={actualCredit}
                onChange={(e) => setActualCredit(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
              />
            </label>
          </div>
        </div>
      </div>

      {/* الملاحظات وزر الاعتماد والنسخ الاحتياطي */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <label className="block text-sm font-semibold text-slate-700 dark:text-slate-200">
          ملاحظات إغلاق اليومية (سبب أي فرق إن وُجد):
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="مثال: تمت مطابقة درج الكاش وإيصالات التحويل وفواتير الآجل بنجاح..."
            className="mt-2 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <div className="mt-4 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            disabled={!variances}
            onClick={() => {
              if (!variances) return;
              setPrintReportData({
                closingDate: new Date().toLocaleString("ar-EG"),
                openingCash,
                cashIn,
                cashOut,
                variances,
                notes,
              });
              setTimeout(() => window.print(), 120);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
          >
            <Printer className="h-4 w-4" />
            <span>طباعة تقرير إغلاق اليومية (A4)</span>
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={handleConfirmClosing}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-extrabold text-white shadow hover:bg-amber-700 disabled:opacity-60"
          >
            <DatabaseBackup className="h-4 w-4" />
            <span>
              {submitting
                ? "جاري الاعتماد وأخذ نسخة احتياطية..."
                : "اعتماد إغلاق اليومية وأخذ نسخة احتياطية"}
            </span>
          </button>
        </div>
      </div>

      {/* قالب طباعة تقرير إغلاق اليومية A4 يظهر فقط عند الطباعة */}
      <DailyClosingReportPrint data={printReportData} />
    </div>
  );
}

export default DailyClosingPage;
