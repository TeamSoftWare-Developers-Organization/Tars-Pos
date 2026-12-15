import React from "react";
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

  return (
    <div className="print-only a4-closing-report" dir="rtl">
      <div className="border-b-2 border-black pb-3 text-center">
        <h1 className="text-xl font-black">Tars POS — تَرس</h1>
        <h2 className="mt-1 text-base font-bold">تقرير إغلاق اليومية وفروقات الخزينة</h2>
        <p className="mt-1 text-xs">تاريخ ووقت الإغلاق: {data.closingDate}</p>
      </div>

      <div className="my-4 grid grid-cols-3 gap-3 rounded border border-black p-3 text-xs">
        <div>
          <span className="font-bold">الرصيد الافتتاحي للكاش: </span>
          <span className="font-mono">{data.openingCash}</span>
        </div>
        <div>
          <span className="font-bold">إجمالي مقبوضات الكاش: </span>
          <span className="font-mono">{data.cashIn}</span>
        </div>
        <div>
          <span className="font-bold">إجمالي مصروفات الكاش: </span>
          <span className="font-mono">{data.cashOut}</span>
        </div>
      </div>

      <table className="w-full border-collapse border border-black text-right text-xs">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-black p-2">القناة المالية</th>
            <th className="border border-black p-2">المتوقع بالنظام</th>
            <th className="border border-black p-2">الفعلي / المراجع</th>
            <th className="border border-black p-2">الفرق (Variance)</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className="border border-black p-2 font-bold">1. خزينة الكاش</td>
            <td className="border border-black p-2 font-mono">{variances.expectedCash}</td>
            <td className="border border-black p-2 font-mono">{variances.actualCash}</td>
            <td className="border border-black p-2 font-mono font-bold">
              {variances.cashVariance}
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2 font-bold">2. التحويل والبطاقات</td>
            <td className="border border-black p-2 font-mono">{variances.expectedTransfer}</td>
            <td className="border border-black p-2 font-mono">{variances.actualTransfer}</td>
            <td className="border border-black p-2 font-mono font-bold">
              {variances.transferVariance}
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2 font-bold">3. الآجل والديون</td>
            <td className="border border-black p-2 font-mono">{variances.expectedCredit}</td>
            <td className="border border-black p-2 font-mono">{variances.actualCredit}</td>
            <td className="border border-black p-2 font-mono font-bold">
              {variances.creditVariance}
            </td>
          </tr>
        </tbody>
      </table>

      {data.notes && (
        <div className="mt-4 rounded border border-black p-3 text-xs">
          <p className="font-bold">ملاحظات الإغلاق:</p>
          <p className="mt-1">{data.notes}</p>
        </div>
      )}

      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-xs">
        <div>
          <p className="font-bold">توقيع أمين الصندوق / الكاشير</p>
          <p className="mt-8 border-t border-black pt-1">الاسم والتوقيع</p>
        </div>
        <div>
          <p className="font-bold">اعتماد الإدارة / المحاسب</p>
          <p className="mt-8 border-t border-black pt-1">الاسم والتوقيع</p>
        </div>
      </div>
    </div>
  );
}

export default DailyClosingReportPrint;
