import React from "react";
import { createPortal } from "react-dom";
import type { DailyClosingVariances } from "../../tauri-types";

export interface DailyClosingReportSaleRow {
  invoiceNumber: string;
  customerName: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: string;
  createdAt: string;
}

export interface DailyClosingReportPrintData {
  closingDate: string;
  openingCash: string;
  cashIn: string;
  cashOut: string;
  totalSalesAmount?: string;
  invoicesCount?: number;
  sales?: DailyClosingReportSaleRow[];
  variances: DailyClosingVariances;
  notes?: string;
}

interface DailyClosingReportPrintProps {
  data: DailyClosingReportPrintData | null;
}

function fmt2(raw: string | undefined | null): string {
  const n = Number.parseFloat(String(raw ?? "0"));
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

function statusArabic(status: string): string {
  switch (status) {
    case "paid":
    case "completed":
      return "مدفوعة";
    case "partial":
      return "جزئي";
    case "credit":
      return "آجل";
    case "cancelled":
      return "ملغاة";
    default:
      return status;
  }
}

export function DailyClosingReportPrint({ data }: DailyClosingReportPrintProps) {
  if (!data) return null;

  const { variances } = data;
  const sales = data.sales ?? [];
  const totalSales = fmt2(data.totalSalesAmount);

  const reportSheet = (
    <div className="print-only a4-closing-report" dir="rtl">
      <div className="border-b-2 border-black pb-3 text-center">
        <h1 className="text-2xl font-black">ترس للزيوت والفلاتر — Tars POS</h1>
        <h2 className="mt-1 text-base font-bold">تقرير إغلاق اليومية وفروقات الخزينة</h2>
        <p className="mt-1 text-xs">تاريخ ووقت التقرير: {data.closingDate}</p>
      </div>

      <div className="my-4 grid grid-cols-4 gap-3 rounded border border-black p-3 text-xs">
        <div>
          <span className="font-bold">الرصيد الافتتاحي: </span>
          <span dir="ltr" className="font-mono font-bold">{fmt2(data.openingCash)} د.ل</span>
        </div>
        <div>
          <span className="font-bold">مقبوضات الكاش: </span>
          <span dir="ltr" className="font-mono font-bold">{fmt2(data.cashIn)} د.ل</span>
        </div>
        <div>
          <span className="font-bold">مصروفات الكاش: </span>
          <span dir="ltr" className="font-mono font-bold">{fmt2(data.cashOut)} د.ل</span>
        </div>
        <div>
          <span className="font-bold">إجمالي المبيعات ({data.invoicesCount ?? sales.length}): </span>
          <span dir="ltr" className="font-mono font-bold">{totalSales} د.ل</span>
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
              {fmt2(variances.expectedCash)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {fmt2(variances.actualCash)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {fmt2(variances.cashVariance)} د.ل
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2.5 font-bold">2. التحويل والبطاقات</td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {fmt2(variances.expectedTransfer)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {fmt2(variances.actualTransfer)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {fmt2(variances.transferVariance)} د.ل
            </td>
          </tr>
          <tr>
            <td className="border border-black p-2.5 font-bold">3. الآجل والديون</td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {fmt2(variances.expectedCredit)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono">
              {fmt2(variances.actualCredit)} د.ل
            </td>
            <td dir="ltr" className="border border-black p-2.5 text-center font-mono font-bold">
              {fmt2(variances.creditVariance)} د.ل
            </td>
          </tr>
        </tbody>
      </table>

      {/* جدول فواتير البيع المسجلة في اليومية */}
      <div className="mt-5">
        <h3 className="mb-2 text-sm font-black">
          عمليات البيع المسجلة في اليومية ({sales.length})
        </h3>
        {sales.length === 0 ? (
          <p className="rounded border border-dashed border-black/50 p-3 text-center text-xs">
            لا توجد فواتير مبيعات مسجلة في هذه اليومية.
          </p>
        ) : (
          <table className="w-full border-collapse border border-black text-right text-xs">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-black p-2">رقم الفاتورة</th>
                <th className="border border-black p-2">العميل</th>
                <th className="border border-black p-2 text-center">الإجمالي</th>
                <th className="border border-black p-2 text-center">المدفوع</th>
                <th className="border border-black p-2 text-center">المتبقي آجل</th>
                <th className="border border-black p-2 text-center">الحالة</th>
                <th className="border border-black p-2 text-center">الوقت</th>
              </tr>
            </thead>
            <tbody>
              {sales.map((s, idx) => (
                <tr key={idx}>
                  <td dir="ltr" className="border border-black p-1.5 text-right font-mono font-bold">
                    {s.invoiceNumber}
                  </td>
                  <td className="border border-black p-1.5">{s.customerName}</td>
                  <td dir="ltr" className="border border-black p-1.5 text-center font-mono font-bold">
                    {fmt2(s.totalAmount)} د.ل
                  </td>
                  <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                    {fmt2(s.paidAmount)} د.ل
                  </td>
                  <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                    {fmt2(s.remainingAmount)} د.ل
                  </td>
                  <td className="border border-black p-1.5 text-center font-bold">
                    {statusArabic(s.status)}
                  </td>
                  <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                    {s.createdAt.slice(0, 19).replace("T", " ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data.notes && (
        <div className="mt-4 rounded border border-black p-3 text-sm">
          <p className="font-bold">ملاحظات الإغلاق:</p>
          <p className="mt-1">{data.notes}</p>
        </div>
      )}

      <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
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

  if (typeof document !== "undefined" && document.body) {
    return createPortal(reportSheet, document.body);
  }

  return reportSheet;
}

export default DailyClosingReportPrint;
