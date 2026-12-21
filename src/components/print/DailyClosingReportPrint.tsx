import React from "react";
import { createPortal } from "react-dom";
import type { DailyClosingVariances } from "../../tauri-types";

export interface DailyClosingReportPrintData {
  closingDate: string;
  openingCash: string;
  cashIn: string;
  cashOut: string;
  variances: DailyClosingVariances;
  notes?: string;
}

interface DailyClosingReportPrintProps {
  data: DailyClosingReportPrintData | null;
}

export function DailyClosingReportPrint({ data }: DailyClosingReportPrintProps) {
  if (!data) return null;

  const { variances } = data;

  const reportSheet = (
    <div className="print-only a4-closing-report" dir="rtl">
      <div className="border-b-2 border-black pb-3 text-center">
        <h1 className="text-2xl font-black">ترس للزيوت والفلاتر — Tars POS</h1>
        <h2 className="mt-1 text-base font-bold">تقرير إغلاق اليومية وفروقات الخزينة</h2>
        <p className="mt-1 text-xs">تاريخ ووقت الإغلاق: {data.closingDate}</p>
      </div>

      <div className="my-5 grid grid-cols-3 gap-3 rounded border border-black p-3 text-sm">
        <div>
          <span className="font-bold">الرصيد الافتتاحي للكاش: </span>
          <span dir="ltr" className="font-mono font-bold">{data.openingCash} د.ل</span>
        </div>
        <div>
          <span className="font-bold">إجمالي مقبوضات الكاش: </span>
          <span dir="ltr" className="font-mono font-bold">{data.cashIn} د.ل</span>
        </div>
        <div>
          <span className="font-bold">إجمالي مصروفات الكاش: </span>
          <span dir="ltr" className="font-mono font-bold">{data.cashOut} د.ل</span>
        </div>
      </div>

      <table className="w-full border-collapse border border-black text-right text-sm">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-black p-2.5">القناة المالية</th>
            <th className="border border-black p-2.5 text-center">المتوقع بالنظام</th>
            <th className="border border-black p-2.5 text-center">الفعلي / المراجع</th>
            <th className="border border-black p-2.5 text-center">الفرق (Variance)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="border border-black p-2.5 font-bold">1. خزينة الكاش</td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.expectedCash} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.actualCash} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {variances.cashVariance} د.ل
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2.5 font-bold">2. التحويل والبطاقات</td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.expectedTransfer} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.actualTransfer} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {variances.transferVariance} د.ل
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2.5 font-bold">3. الآجل والديون</td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.expectedCredit} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {variances.actualCredit} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {variances.creditVariance} د.ل
            </td>
          </tr>
        </tbody>
      </table>

      {data.notes && (
        <div className="mt-5 rounded border border-black p-3 text-sm">
          <p className="font-bold">ملاحظات الإغلاق:</p>
          <p className="mt-1">{data.notes}</p>
        </div>
      )}

      <div className="mt-12 grid grid-cols-2 gap-8 text-center text-sm">
        <div>
          <p className="font-bold">توقيع أمين الصندوق / الكاشير</p>
          <p className="mt-10 border-t border-black pt-1">الاسم والتوقيع</p>
        </div>
        <div>
          <p className="font-bold">اعتماد الإدارة / المحاسب</p>
          <p className="mt-10 border-t border-black pt-1">الاسم والتوقيع</p>
        </div>
      </div>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(reportSheet, document.body);
  }

  return reportSheet;
}

export default DailyClosingReportPrint;
