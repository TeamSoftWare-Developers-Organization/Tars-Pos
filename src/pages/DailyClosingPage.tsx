import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  DatabaseBackup,
  Printer,
  ReceiptText,
  RefreshCw,
} from "lucide-react";
import {
  DailyClosingReportPrint,
  type DailyClosingReportPrintData,
} from "../components/print/DailyClosingReportPrint";
import type {
  BackupResult,
  DailyClosingSummary,
  DailyClosingVariances,
  DailyClosingVariancesRequest,
} from "../tauri-types";

interface DailyClosingPageProps {
  onClosingCompleted?: () => void;
}

interface ActiveDailyClosingSaleItem {
  id: number;
  invoiceNumber: string;
  customerName: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: string;
  createdAt: string;
}

interface ActiveDailyClosingSnapshot {
  dailyClosingId: number;
  status?: string;
  openingCash: string;
  cashIn: string;
  cashOut: string;
  expectedTransfer: string;
  expectedCredit: string;
  actualCashCounted?: string | null;
  closedNotes?: string | null;
  totalSalesAmount: string;
  invoicesCount: number;
  sales: ActiveDailyClosingSaleItem[];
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

function normalizeNonNegativeCashVariances(
  v: DailyClosingVariances
): DailyClosingVariances {
  const expCashNum = Math.abs(Number.parseFloat(v.expectedCash || "0") || 0);
  const actCashNum = Number.parseFloat(v.actualCash || "0") || 0;
  const cashVarNum = actCashNum - expCashNum;

  const expTransNum = Number.parseFloat(v.expectedTransfer || "0") || 0;
  const actTransNum = Number.parseFloat(v.actualTransfer || "0") || 0;
  const transVarNum = actTransNum - expTransNum;

  const expCredNum = Number.parseFloat(v.expectedCredit || "0") || 0;
  const actCredNum = Number.parseFloat(v.actualCredit || "0") || 0;
  const credVarNum = actCredNum - expCredNum;

  return {
    expectedCash: expCashNum.toFixed(2),
    actualCash: actCashNum.toFixed(2),
    cashVariance: cashVarNum.toFixed(2),
    expectedTransfer: expTransNum.toFixed(2),
    actualTransfer: actTransNum.toFixed(2),
    transferVariance: transVarNum.toFixed(2),
    expectedCredit: expCredNum.toFixed(2),
    actualCredit: actCredNum.toFixed(2),
    creditVariance: credVarNum.toFixed(2),
    hasAnyVariance:
      Math.abs(cashVarNum) > 0.001 ||
      Math.abs(transVarNum) > 0.001 ||
      Math.abs(credVarNum) > 0.001,
  };
}

function localDecimalFallback(
  req: DailyClosingVariancesRequest
): DailyClosingVariances {
  const num = (v: string) => {
    const parsed = Number.parseFloat(v || "0");
    return Number.isFinite(parsed) ? parsed : 0;
  };
  const fmt = (n: number) => n.toFixed(2);

  const expectedCash = Math.abs(
    num(req.openingCash) + num(req.cashIn) - num(req.cashOut)
  );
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

function formatInvoiceStatus(status: string): { label: string; cls: string } {
  switch (status) {
    case "paid":
    case "completed":
      return {
        label: "مدفوعة بالكامل",
        cls: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300",
      };
    case "partial":
      return {
        label: "مدفوعة جزئياً",
        cls: "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
      };
    case "credit":
      return {
        label: "آجل",
        cls: "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300",
      };
    case "cancelled":
      return {
        label: "ملغاة",
        cls: "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
      };
    default:
      return {
        label: status,
        cls: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300",
      };
  }
}

export function DailyClosingPage({ onClosingCompleted }: DailyClosingPageProps) {
  const [dailyClosingId, setDailyClosingId] = useState<number | null>(null);
  const [snapshotStatus, setSnapshotStatus] = useState<string>("open");
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);
  const [totalSalesAmount, setTotalSalesAmount] = useState("0.00");
  const [salesList, setSalesList] = useState<ActiveDailyClosingSaleItem[]>([]);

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

  const loadLiveDailyClosingSnapshot = useCallback(async () => {
    setLoadingSnapshot(true);
    setErrorMsg(null);
    try {
      const snapshot = await invokeTauriCommand<ActiveDailyClosingSnapshot>(
        "get_active_daily_closing_snapshot"
      );

      setDailyClosingId(snapshot.dailyClosingId);
      setSnapshotStatus(snapshot.status ?? "open");
      setOpeningCash(snapshot.openingCash);
      setCashIn(snapshot.cashIn);
      setCashOut(snapshot.cashOut);
      setExpectedTransfer(snapshot.expectedTransfer);
      setExpectedCredit(snapshot.expectedCredit);
      setTotalSalesAmount(snapshot.totalSalesAmount);
      setSalesList(snapshot.sales);

      const expectedCashNum = Math.abs(
        (Number.parseFloat(snapshot.openingCash) || 0) +
          (Number.parseFloat(snapshot.cashIn) || 0) -
          (Number.parseFloat(snapshot.cashOut) || 0)
      );

      if (snapshot.status === "closed_today" && snapshot.actualCashCounted) {
        setActualCash(snapshot.actualCashCounted);
      } else {
        setActualCash(expectedCashNum.toFixed(2));
      }
      if (snapshot.status === "closed_today" && snapshot.closedNotes) {
        setNotes(snapshot.closedNotes);
      }
      setActualTransfer(snapshot.expectedTransfer);
      setActualCredit(snapshot.expectedCredit);
    } catch (err) {
      setErrorMsg(
        `تعذر تحميل عمليات اليومية من قاعدة البيانات: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    } finally {
      setLoadingSnapshot(false);
    }
  }, []);

  useEffect(() => {
    void loadLiveDailyClosingSnapshot();
  }, [loadLiveDailyClosingSnapshot]);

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
        if (active) setVariances(normalizeNonNegativeCashVariances(res));
      })
      .catch(() => {
        if (active) setVariances(normalizeNonNegativeCashVariances(localDecimalFallback(req)));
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

    const isDailyEmpty =
      salesList.length === 0 &&
      Math.abs(Number.parseFloat(cashIn || "0")) < 0.005 &&
      Math.abs(Number.parseFloat(cashOut || "0")) < 0.005 &&
      Math.abs(Number.parseFloat(expectedTransfer || "0")) < 0.005 &&
      Math.abs(Number.parseFloat(expectedCredit || "0")) < 0.005 &&
      Math.abs(Number.parseFloat(totalSalesAmount || "0")) < 0.005;

    if (isDailyEmpty) {
      setStatusMsg(null);
      setErrorMsg(
        "تنبيه: لا يمكن إغلاق يومية فارغة! لا توجد أي فواتير مبيعات أو مقبوضات أو مصروفات مسجلة في اليومية الحالية."
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (dailyClosingId !== null && snapshotStatus !== "closed_today") {
        await invokeTauriCommand<DailyClosingSummary>("close_daily_shift", {
          dailyClosingId,
          actualCashCounted: actualCash,
          closedByUserId: null,
          notes: notes.trim() || null,
        });
      }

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
        `تم اعتماد وحفظ إغلاق اليومية بنجاح (فرق الكاش: ${variances.cashVariance} | فرق التحويل: ${variances.transferVariance} | فرق الآجل: ${variances.creditVariance})${backupMessage} — يمكنك الآن طباعة التقرير المعتمد أدناه.`
      );
      setSnapshotStatus("closed_today");
      onClosingCompleted?.();
      await loadLiveDailyClosingSnapshot();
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
            يتم سحب جميع عمليات البيع والتحصيل والمصروفات تلقائياً من قاعدة البيانات —{" "}
            <span className="font-bold text-slate-800 dark:text-slate-200">
              عدد الفواتير: {salesList.length} | إجمالي المبيعات: {totalSalesAmount}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loadingSnapshot}
            onClick={() => void loadLiveDailyClosingSnapshot()}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-60 dark:border-amber-700/60 dark:bg-amber-950/40 dark:text-amber-200"
          >
            <RefreshCw className={`h-4 w-4 ${loadingSnapshot ? "animate-spin" : ""}`} />
            <span>{loadingSnapshot ? "جاري التحديث..." : "تحديث عمليات اليوم"}</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setActualCash(variances?.expectedCash ?? "0.00");
              setActualTransfer(expectedTransfer);
              setActualCredit(expectedCredit);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>تعبئة القيم المتوقعة</span>
          </button>
        </div>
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
              <span dir="ltr" className="font-mono text-base font-bold">
                {variances?.expectedCash ?? "0.00"}
              </span>
            </div>

            <label className="block">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                الكاش الفعلي المعدود في الصندوق:
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                dir="ltr"
                value={actualCash}
                onChange={(e) => setActualCash(e.target.value)}
                className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-right font-mono text-base font-bold dark:border-slate-700 dark:bg-slate-950"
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

      {/* جدول عمليات البيع المسجلة في اليومية الحالية */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
            <ReceiptText className="h-5 w-5 text-amber-600" />
            <span>عمليات البيع المسجلة في اليومية الحالية ({salesList.length})</span>
          </div>
          <span className="rounded-lg bg-slate-100 px-3 py-1 font-mono text-sm font-bold text-slate-800 dark:bg-slate-800 dark:text-slate-200">
            إجمالي المبيعات: {totalSalesAmount}
          </span>
        </div>

        {salesList.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
            لا توجد فواتير بيع مسجلة في اليومية المفتوحة حالياً.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
                  <th className="px-3 py-2">رقم الفاتورة</th>
                  <th className="px-3 py-2">العميل</th>
                  <th className="px-3 py-2">الإجمالي</th>
                  <th className="px-3 py-2">المدفوع</th>
                  <th className="px-3 py-2">المتبقي آجل</th>
                  <th className="px-3 py-2">الحالة</th>
                  <th className="px-3 py-2">الوقت</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {salesList.map((sale) => {
                  const badge = formatInvoiceStatus(sale.status);
                  return (
                    <tr key={sale.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                        {sale.invoiceNumber}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700 dark:text-slate-300">
                        {sale.customerName}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-bold text-slate-900 dark:text-white">
                        {sale.totalAmount}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
                        {sale.paidAmount}
                      </td>
                      <td className="px-3 py-2.5 font-mono font-semibold text-purple-700 dark:text-purple-400">
                        {sale.remainingAmount}
                      </td>
                      <td className="px-3 py-2.5">
                        <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${badge.cls}`}>
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-xs text-slate-500 dark:text-slate-400">
                        {sale.createdAt.slice(0, 19).replace("T", " ")}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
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
                totalSalesAmount,
                invoicesCount: salesList.length,
                sales: salesList,
                variances,
                notes,
              });
              setTimeout(() => window.print(), 150);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
          >
            <Printer className="h-4 w-4" />
            <span>طباعة تقرير إغلاق اليومية (A4)</span>
          </button>

          <button
            type="button"
            disabled={submitting || snapshotStatus === "closed_today"}
            onClick={handleConfirmClosing}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-extrabold text-white shadow hover:bg-amber-700 disabled:opacity-60"
          >
            <DatabaseBackup className="h-4 w-4" />
            <span>
              {submitting
                ? "جاري الاعتماد وأخذ نسخة احتياطية..."
                : snapshotStatus === "closed_today"
                ? "تم اعتماد إغلاق اليومية (جاهز للطباعة)"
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
