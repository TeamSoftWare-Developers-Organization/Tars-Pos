import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Landmark,
  Lock,
  Printer,
  X,
} from "lucide-react";
import type { DailyClosingSummary } from "../tauri-types";
import {
  calculateDailyClosing,
  closeDailyShift,
} from "../services/tauriApi";
import { DailyClosingPrintReport } from "./DailyClosingPrintReport";

interface ShiftClosingModalProps {
  shiftId: number;
  isOpen: boolean;
  onClose: () => void;
  onShiftClosed: (summary: DailyClosingSummary) => void;
}

export const ShiftClosingModal: React.FC<ShiftClosingModalProps> = ({
  shiftId,
  isOpen,
  onClose,
  onShiftClosed,
}) => {
  const [summary, setSummary] = useState<DailyClosingSummary | null>(null);
  const [actualCash, setActualCash] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [loading, setLoading] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [paperFormat, setPaperFormat] = useState<"a4" | "thermal">("a4");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    setActualCash("");
    setNotes("");
    setLoading(true);
    calculateDailyClosing(shiftId)
      .then((data) => setSummary(data))
      .catch((err) =>
        setError(err instanceof Error ? err.message : String(err))
      )
      .finally(() => setLoading(false));
  }, [isOpen, shiftId]);

  if (!isOpen) return null;

  const expectedCashNum = summary ? Number(summary.expectedCashInDrawer) : 0;
  const hasActualInput = actualCash.trim() !== "" && !Number.isNaN(Number(actualCash));
  const actualCashNum = hasActualInput ? Number(actualCash) : 0;
  const liveVariance = hasActualInput ? actualCashNum - expectedCashNum : null;

  const handleConfirmClose = async () => {
    if (!hasActualInput || actualCashNum < 0) {
      setError("يرجى إدخال المبلغ الفعلي الموجود في الدرج بشكل صحيح.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const closedSummary = await closeDailyShift(
        shiftId,
        actualCashNum.toFixed(2),
        notes.trim() || undefined
      );
      onShiftClosed(closedSummary);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
      <div className="w-full max-w-3xl rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-700 dark:bg-slate-900">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4 dark:border-slate-700">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400">
              <Lock className="h-6 w-6" />
            </div>
            <div>
              <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                إغلاق الوردية وجرد الخزينة (#{shiftId})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                فصل تام بين درج الكاش الفعلي والتحويلات المصرفية
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-2 text-slate-500 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800"
          >
            <X className="h-6 w-6" />
          </button>
        </div>

        {/* Body */}
        <div className="max-h-[80vh] overflow-y-auto p-6">
          {loading ? (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400">
              جاري احتساب ملخص الوردية...
            </div>
          ) : summary ? (
            <div className="space-y-6">
              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300">
                  <AlertTriangle className="h-5 w-5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {/* Split Summary Cards: Cash Drawer vs Bank Transfers */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {/* Cash Drawer */}
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/20">
                  <div className="mb-3 flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300">
                    <Banknote className="h-5 w-5" />
                    <span>حركة درج الكاش الفعلي</span>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        رصيد بداية الوردية:
                      </span>
                      <span className="font-semibold text-slate-900 dark:text-white">
                        {summary.openingCashBalance} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        + مبيعات الكاش:
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {summary.cashSalesInflow} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        + سندات قبض كاش:
                      </span>
                      <span className="font-semibold text-emerald-700 dark:text-emerald-400">
                        {summary.cashReceiptsInflow} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        - مرتجعات مبيعات كاش:
                      </span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {summary.salesReturnsCash} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        - مصروفات النقل النقدية:
                      </span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {summary.transportExpensesCash} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        - مصروفات كاش أخرى:
                      </span>
                      <span className="font-semibold text-rose-600 dark:text-rose-400">
                        {summary.cashExpensesOutflow} ج.م
                      </span>
                    </div>
                    <div className="mt-2 flex justify-between border-t border-emerald-200 pt-2 text-base font-bold dark:border-emerald-800">
                      <span className="text-emerald-900 dark:text-emerald-200">
                        الكاش المتوقع بالدرج:
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-300">
                        {summary.expectedCashInDrawer} ج.م
                      </span>
                    </div>
                  </div>
                </div>

                {/* Bank Transfers & Cards */}
                <div className="rounded-2xl border border-sky-200 bg-sky-50/60 p-4 dark:border-sky-900/60 dark:bg-sky-950/20">
                  <div className="mb-3 flex items-center gap-2 font-bold text-sky-800 dark:text-sky-300">
                    <Landmark className="h-5 w-5" />
                    <span>التحويلات المصرفية والبطاقات (خارج الدرج)</span>
                  </div>
                  <div className="space-y-2 text-sm">
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        إجمالي التحويلات (مبيعات + قبض):
                      </span>
                      <span className="font-semibold text-sky-700 dark:text-sky-300">
                        {summary.bankTransferTotal} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        منها سندات قبض تحويل:
                      </span>
                      <span className="font-medium text-slate-800 dark:text-slate-200">
                        {summary.bankReceiptsInflow} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-600 dark:text-slate-400">
                        مدفوعات البطاقات:
                      </span>
                      <span className="font-semibold text-sky-700 dark:text-sky-300">
                        {summary.cardPaymentsTotal} ج.م
                      </span>
                    </div>
                    <div className="mt-2 flex justify-between border-t border-sky-200 pt-2 text-base font-bold dark:border-sky-800">
                      <span className="text-sky-900 dark:text-sky-200">
                        إجمالي غير النقدي:
                      </span>
                      <span className="text-sky-700 dark:text-sky-300">
                        {summary.totalNonCash} ج.م
                      </span>
                    </div>
                    <div className="flex justify-between pt-1 text-xs text-slate-500 dark:text-slate-400">
                      <span>إجمالي مبيعات الوردية (كل القنوات):</span>
                      <span className="font-semibold">
                        {summary.totalRevenueAllChannels} ج.م
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Actual Cash Input & Live Variance */}
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4 dark:border-slate-700 dark:bg-slate-800/60">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <div>
                    <label className="mb-2 block text-sm font-bold text-slate-700 dark:text-slate-200">
                      المبلغ الفعلي الموجود في الدرج (Actual Cash) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={actualCash}
                      onChange={(e) => setActualCash(e.target.value)}
                      placeholder="أدخل جرد الكاش الفعلي..."
                      className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3.5 text-lg font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>

                  <div>
                    <label className="mb-2 block text-sm font-bold text-slate-700 dark:text-slate-200">
                      فارق الصندوق (Cash Variance) لحظياً
                    </label>
                    <div
                      className={`flex h-[54px] items-center justify-between rounded-xl border px-4 text-lg font-bold ${
                        liveVariance === null
                          ? "border-slate-200 bg-white text-slate-400 dark:border-slate-700 dark:bg-slate-900"
                          : liveVariance === 0
                            ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
                            : liveVariance < 0
                              ? "border-rose-300 bg-rose-50 text-rose-700 dark:border-rose-700 dark:bg-rose-950/40 dark:text-rose-300"
                              : "border-amber-300 bg-amber-50 text-amber-700 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
                      }`}
                    >
                      <span>
                        {liveVariance === null
                          ? "بانتظار إدخال الجرد"
                          : liveVariance === 0
                            ? "متطابق تماماً"
                            : liveVariance < 0
                              ? "عجز بالدرج"
                              : "زيادة بالدرج"}
                      </span>
                      <span>
                        {liveVariance === null
                          ? "--"
                          : `${liveVariance > 0 ? "+" : ""}${liveVariance.toFixed(2)} ج.م`}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4">
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    ملاحظات الإغلاق (اختياري)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="مثال: تسليم العهدة للوردية المسائية..."
                    className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm text-slate-900 focus:border-amber-500 focus:outline-none dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Hidden/Print-Ready Daily Closing Report */}
              <div className="hidden print:block">
                <DailyClosingPrintReport
                  summary={summary}
                  liveActualCash={actualCash}
                  paperFormat={paperFormat}
                />
              </div>
            </div>
          ) : null}
        </div>

        {/* Footer */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 px-6 py-4 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <select
              value={paperFormat}
              onChange={(e) => setPaperFormat(e.target.value as "a4" | "thermal")}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs font-bold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
            >
              <option value="a4">طباعة A4</option>
              <option value="thermal">طباعة حرارية 80mm</option>
            </select>
            <button
              type="button"
              disabled={!summary}
              onClick={() => window.print()}
              className="flex items-center gap-2 rounded-xl border border-sky-300 bg-sky-50 px-4 py-2.5 text-sm font-bold text-sky-700 hover:bg-sky-100 disabled:opacity-50 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
            >
              <Printer className="h-4 w-4" />
              <span>طباعة تقرير الوردية</span>
            </button>
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-600 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              إلغاء
            </button>
            <button
              type="button"
              disabled={loading || submitting || !hasActualInput}
              onClick={handleConfirmClose}
              className="flex items-center gap-2 rounded-xl bg-amber-600 px-6 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-5 w-5" />
              <span>
                {submitting ? "جاري الإغلاق..." : "اعتماد وإغلاق الوردية"}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
