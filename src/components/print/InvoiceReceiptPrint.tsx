import React from "react";
import { createPortal } from "react-dom";

export interface ReceiptPrintItem {
  productName: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface InvoiceReceiptPrintData {
  invoiceNumber: string;
  dateTime: string;
  customerName?: string | null;
  items: ReceiptPrintItem[];
  subtotal: string;
  discountAmount: string;
  taxAmount: string;
  totalAmount: string;
  cashPaid: string;
  bankTransferPaid: string;
  bankTransferRef?: string | null;
  cardPaid: string;
  cardRef?: string | null;
  remainingCredit: string;
}

interface InvoiceReceiptPrintProps {
  data: InvoiceReceiptPrintData | null;
}

export function InvoiceReceiptPrint({ data }: InvoiceReceiptPrintProps) {
  if (!data) return null;

  const invoiceSheet = (
    <div className="print-only a4-sales-invoice" dir="rtl">
      {/* ترويسة الفاتورة */}
      <div className="mb-6 flex items-start justify-between border-b-2 border-black pb-4">
        <div>
          <h1 className="text-3xl font-black tracking-tight text-black">
            ترس للزيوت والفلاتر
          </h1>
          <p className="mt-1 text-sm font-bold text-gray-700">
            Tars POS — نظام إدارة المبيعات والمخزون
          </p>
        </div>

        <div className="text-left">
          <div className="inline-block rounded-md border-2 border-black px-4 py-1.5 text-lg font-black text-black">
            فاتورة مبيعات
          </div>
          <p className="mt-2 font-mono text-sm font-bold text-black">
            رقم الفاتورة: {data.invoiceNumber}
          </p>
          <p className="mt-0.5 text-sm text-gray-800">
            التاريخ والوقت: {data.dateTime}
          </p>
        </div>
      </div>

      {/* بيانات العميل */}
      <div className="mb-6 grid grid-cols-2 gap-4 rounded-lg border border-black/40 bg-gray-50 p-4 text-sm">
        <div>
          <span className="font-bold text-gray-700">العميل: </span>
          <span className="text-base font-extrabold text-black">
            {data.customerName || "عميل نقدي عام"}
          </span>
        </div>
        <div className="text-left">
          <span className="font-bold text-gray-700">عدد الأصناف: </span>
          <span className="font-mono text-base font-extrabold text-black">
            {data.items.length}
          </span>
        </div>
      </div>

      {/* جدول الأصناف بمقاس A4 */}
      <table className="mb-6 w-full border-collapse border border-black text-right text-sm">
        <thead>
          <tr className="bg-gray-100 text-black">
            <th className="w-12 border border-black px-3 py-2.5 text-center font-extrabold">
              م
            </th>
            <th className="border border-black px-3 py-2.5 font-extrabold">
              الصنف
            </th>
            <th className="w-28 border border-black px-3 py-2.5 text-center font-extrabold">
              الكمية
            </th>
            <th className="w-32 border border-black px-3 py-2.5 text-center font-extrabold">
              سعر الوحدة
            </th>
            <th className="w-36 border border-black px-3 py-2.5 text-left font-extrabold">
              الإجمالي
            </th>
          </tr>
        </thead>
        <tbody>
          {data.items.length === 0 ? (
            <tr>
              <td
                colSpan={5}
                className="border border-black px-4 py-6 text-center text-gray-600"
              >
                لا توجد أصناف مضافة في الفاتورة
              </td>
            </tr>
          ) : (
            data.items.map((item, idx) => (
              <tr key={idx}>
                <td className="border border-black px-3 py-2.5 text-center font-mono">
                  {idx + 1}
                </td>
                <td className="border border-black px-3 py-2.5 font-bold text-black">
                  {item.productName}
                </td>
                <td className="border border-black px-3 py-2.5 text-center font-mono">
                  {item.quantity}
                </td>
                <td className="border border-black px-3 py-2.5 text-center font-mono">
                  {item.unitPrice} د.ل
                </td>
                <td className="border border-black px-3 py-2.5 text-left font-mono font-bold">
                  {item.lineTotal} د.ل
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {/* ملخص المبالغ وقنوات الدفع */}
      <div className="grid grid-cols-2 gap-6">
        {/* تفاصيل الدفع */}
        <div className="rounded-lg border border-black/50 p-4 text-sm">
          <h2 className="mb-3 border-b border-black/30 pb-1.5 text-base font-extrabold text-black">
            تفاصيل الدفع
          </h2>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span>مدفوع كاش (نقدي):</span>
              <span className="font-mono font-bold">{data.cashPaid} د.ل</span>
            </div>
            {Number(data.bankTransferPaid) > 0 && (
              <div className="flex justify-between">
                <span>
                  تحويل بنكي{" "}
                  {data.bankTransferRef ? `(${data.bankTransferRef})` : ""}:
                </span>
                <span className="font-mono font-bold">
                  {data.bankTransferPaid} د.ل
                </span>
              </div>
            )}
            {Number(data.cardPaid) > 0 && (
              <div className="flex justify-between">
                <span>
                  بطاقة {data.cardRef ? `(${data.cardRef})` : ""}:
                </span>
                <span className="font-mono font-bold">{data.cardPaid} د.ل</span>
              </div>
            )}
            {Number(data.remainingCredit) > 0 && (
              <div className="flex justify-between border-t border-dashed border-black/40 pt-2 font-extrabold">
                <span>المتبقي آجل (ذمة العميل):</span>
                <span className="font-mono">{data.remainingCredit} د.ل</span>
              </div>
            )}
          </div>
        </div>

        {/* الإجماليات */}
        <div className="rounded-lg border-2 border-black p-4 text-sm">
          <h2 className="mb-3 border-b border-black/30 pb-1.5 text-base font-extrabold text-black">
            ملخص الفاتورة
          </h2>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span>المجموع الفرعي:</span>
              <span className="font-mono font-bold">{data.subtotal} د.ل</span>
            </div>
            {Number(data.discountAmount) > 0 && (
              <div className="flex justify-between">
                <span>الخصم:</span>
                <span dir="ltr" className="font-mono font-bold">
                  {data.discountAmount.replace(/^-/, "")} د.ل
                </span>
              </div>
            )}
            {Number(data.taxAmount) > 0 && (
              <div className="flex justify-between">
                <span>الضريبة:</span>
                <span className="font-mono font-bold">{data.taxAmount} د.ل</span>
              </div>
            )}
            <div className="mt-2 flex justify-between border-t-2 border-black pt-2.5 text-lg font-black text-black">
              <span>الصافي النهائي:</span>
              <span className="font-mono">{data.totalAmount} د.ل</span>
            </div>
          </div>
        </div>
      </div>

      {/* التوقيع والتذييل */}
      <div className="mt-12 grid grid-cols-2 gap-8 pt-6 text-center text-sm text-gray-800">
        <div>
          <p className="font-bold">توقيع البائع / المحاسب</p>
          <div className="mx-auto mt-8 w-48 border-b border-black" />
        </div>
        <div>
          <p className="font-bold">توقيع العميل / المستلم</p>
          <div className="mx-auto mt-8 w-48 border-b border-black" />
        </div>
      </div>

      <p className="mt-10 border-t border-dashed border-black pt-3 text-center text-sm font-semibold text-gray-800">
        شكراً لتعاملكم مع ترس للزيوت والفلاتر
      </p>
    </div>
  );

  if (typeof document !== "undefined" && document.body) {
    return createPortal(invoiceSheet, document.body);
  }

  return invoiceSheet;
}

export default InvoiceReceiptPrint;
