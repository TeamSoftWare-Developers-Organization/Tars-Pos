import React from "react";
import { createPortal } from "react-dom";
import type { DailyClosingSummary } from "../tauri-types";

interface DailyClosingPrintReportProps {
  summary: DailyClosingSummary;
  liveActualCash?: string;
  paperFormat?: "a4" | "thermal";
}

function fmt2(raw: string | number | null | undefined): string {
  const n = Number.parseFloat(String(raw ?? "0"));
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

export const DailyClosingPrintReport: React.FC<DailyClosingPrintReportProps> = ({
  summary,
  liveActualCash,
  paperFormat = "a4",
}) => {
  const expected = Math.abs(Number(summary.expectedCashInDrawer || 0));
  const actualVal =
    liveActualCash !== undefined && liveActualCash.trim() !== ""
      ? Math.abs(Number(liveActualCash))
      : summary.actualCashCounted !== null
        ? Math.abs(Number(summary.actualCashCounted))
        : null;
  const variance = actualVal !== null ? actualVal - expected : null;

  const renderContent = (isPrintPortal: boolean) => (
    <div
      id={isPrintPortal ? undefined : "daily-closing-print-area"}
      dir="rtl"
      className={
        isPrintPortal
          ? "print-only a4-closing-report"
          : `no-print mx-auto rounded-xl border border-slate-300 bg-white p-5 text-slate-900 ${
              paperFormat === "thermal" ? "max-w-[80mm] text-xs" : "max-w-2xl text-sm"
            }`
      }
    >
      <div className="border-b-2 border-slate-800 pb-3 text-center">
        <h2 className="text-xl font-extrabold">ترس للزيوت والفلاتر — Tars POS</h2>
        <p className="font-bold text-slate-700">تقرير إغلاق اليومية</p>
        <p className="mt-1 text-xs text-slate-600">
          تاريخ اليومية: {summary.businessDate || "اليوم"} • رقم السجل: #{summary.dailyClosingId} • الحالة:{" "}
          {summary.status === "closed" ? "مغلقة ومعتمدة" : "مفتوحة (معاينة حية)"}
        </p>
      </div>

      <div className="my-3 grid grid-cols-2 gap-2 border-b border-slate-200 pb-3 text-xs">
        <div>
          <span className="text-slate-500">وقت الفتح: </span>
          <span className="font-semibold">
            {summary.openedAt
              ? new Date(summary.openedAt).toLocaleString("ar-EG")
              : "غير متاح"}
          </span>
        </div>
        <div>
          <span className="text-slate-500">وقت الإغلاق: </span>
          <span className="font-semibold">
            {summary.closedAt
              ? new Date(summary.closedAt).toLocaleString("ar-EG")
              : "قيد التشغيل"}
          </span>
        </div>
      </div>

      {/* Cash Drawer Section */}
      <div className="mb-4">
        <h3 className="mb-2 border-b border-slate-300 pb-1 font-bold">
          أولاً: حركة درج الكاش الفعلي
        </h3>
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <span>الرصيد الافتتاحي للكاش:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.openingCashBalance)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>+ مبيعات الكاش:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.cashSalesInflow)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>+ سندات قبض كاش:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.cashReceiptsInflow)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>- مرتجعات مبيعات كاش:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.salesReturnsCash)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>- مصروفات النقل النقدية:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.transportExpensesCash)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>- مصروفات كاش أخرى:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.cashExpensesOutflow)} د.ل</span>
          </div>
          <div className="flex justify-between border-t border-slate-300 pt-1.5 font-extrabold">
            <span>الكاش المتوقع بالدرج (Expected Cash):</span>
            <span dir="ltr" className="font-mono">{expected.toFixed(2)} د.ل</span>
          </div>
          <div className="flex justify-between font-bold">
            <span>الكاش الفعلي المعدود (Actual Cash):</span>
            <span dir="ltr" className="font-mono">{actualVal !== null ? `${actualVal.toFixed(2)} د.ل` : "--"}</span>
          </div>
          <div className="flex justify-between font-extrabold">
            <span>فارق الصندوق (Cash Variance):</span>
            <span dir="ltr" className="font-mono">
              {variance !== null
                ? `${variance > 0 ? "+" : ""}${variance.toFixed(2)} د.ل (${
                    Math.abs(variance) < 0.005 ? "متطابق" : variance < 0 ? "عجز" : "زيادة"
                  })`
                : "--"}
            </span>
          </div>
        </div>
      </div>

      {/* Bank Transfers & Cards Section */}
      <div className="mb-3 border-t border-slate-300 pt-3">
        <h3 className="mb-2 border-b border-slate-300 pb-1 font-bold">
          ثانياً: التحويلات المصرفية والبطاقات (مفصولة عن الدرج)
        </h3>
        <div className="space-y-1.5">
          <div className="flex justify-between">
            <span>إجمالي التحويلات المصرفية (مبيعات + قبض):</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.bankTransferTotal)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>منها سندات قبض تحويل:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.bankReceiptsInflow)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>مرتجعات مبيعات تحويل بنكي:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.salesReturnsBank)} د.ل</span>
          </div>
          <div className="flex justify-between">
            <span>مدفوعات البطاقات:</span>
            <span dir="ltr" className="font-mono font-semibold">{fmt2(summary.cardPaymentsTotal)} د.ل</span>
          </div>
          <div className="flex justify-between border-t border-slate-300 pt-1.5 font-extrabold">
            <span>إجمالي الإيرادات (كاش + غير نقدي):</span>
            <span dir="ltr" className="font-mono">{fmt2(summary.totalRevenueAllChannels)} د.ل</span>
          </div>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-2 gap-8 border-t border-dashed border-slate-400 pt-4 text-center text-xs text-slate-700">
        <div>
          <p className="font-bold">توقيع الكاشير</p>
          <p className="mt-8 border-t border-slate-400 pt-1">الاسم والتوقيع</p>
        </div>
        <div>
          <p className="font-bold">توقيع المراجع / المحاسب</p>
          <p className="mt-8 border-t border-slate-400 pt-1">الاسم والتوقيع</p>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {renderContent(false)}
      {typeof document !== "undefined" && document.body
        ? createPortal(renderContent(true), document.body)
        : null}
    </>
  );
};
