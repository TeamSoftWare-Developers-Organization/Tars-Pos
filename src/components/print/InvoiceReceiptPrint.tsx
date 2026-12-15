import React from "react";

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

  return (
    <div className="print-only thermal-receipt-80mm" dir="rtl">
      <div className="border-b border-dashed border-black pb-2 text-center">
        <h1 className="text-base font-black">Tars POS — تَرس</h1>
        <p className="text-[10px]">قطع الغيار الأصلية والزيوت</p>
        <p className="mt-1 font-mono text-[10px]">فاتورة: {data.invoiceNumber}</p>
        <p className="text-[10px]">{data.dateTime}</p>
        {data.customerName && (
          <p className="text-[10px] font-bold">العميل: {data.customerName}</p>
        )}
      </div>

      <table className="my-2 w-full text-right text-[10px]">
        <thead>
          <tr className="border-b border-black">
            <th className="py-1">الصنف</th>
            <th className="py-1 text-center">الكمية</th>
            <th className="py-1 text-left">الإجمالي</th>
          </tr>
        </thead>
        <tbody>
          {data.items.map((item, idx) => (
            <tr key={idx} className="border-b border-dotted border-black/40">
              <td className="py-1 font-semibold">{item.productName}</td>
              <td className="py-1 text-center font-mono">{item.quantity}</td>
              <td className="py-1 text-left font-mono">{item.lineTotal}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className="space-y-1 border-t border-dashed border-black pt-2 text-[11px]">
        <div className="flex justify-between">
          <span>المجموع الفرعي:</span>
          <span className="font-mono">{data.subtotal}</span>
        </div>
        {Number(data.discountAmount) > 0 && (
          <div className="flex justify-between">
            <span>الخصم:</span>
            <span className="font-mono">-{data.discountAmount}</span>
          </div>
        )}
        {Number(data.taxAmount) > 0 && (
          <div className="flex justify-between">
            <span>الضريبة:</span>
            <span className="font-mono">{data.taxAmount}</span>
          </div>
        )}
        <div className="flex justify-between border-y border-black py-1 text-xs font-black">
          <span>الصافي النهائي:</span>
          <span className="font-mono">{data.totalAmount}</span>
        </div>
      </div>

      {/* فصل قنوات الدفع بوضوح في الإيصال */}
      <div className="mt-2 space-y-1 text-[10px]">
        <div className="flex justify-between">
          <span>مدفوع كاش:</span>
          <span className="font-mono font-bold">{data.cashPaid}</span>
        </div>
        {Number(data.bankTransferPaid) > 0 && (
          <div className="flex justify-between">
            <span>
              تحويل بنكي {data.bankTransferRef ? `(${data.bankTransferRef})` : ""}:
            </span>
            <span className="font-mono font-bold">{data.bankTransferPaid}</span>
          </div>
        )}
        {Number(data.cardPaid) > 0 && (
          <div className="flex justify-between">
            <span>بطاقة {data.cardRef ? `(${data.cardRef})` : ""}:</span>
            <span className="font-mono font-bold">{data.cardPaid}</span>
          </div>
        )}
        {Number(data.remainingCredit) > 0 && (
          <div className="flex justify-between font-bold">
            <span>المتبقي آجل (دين):</span>
            <span className="font-mono">{data.remainingCredit}</span>
          </div>
        )}
      </div>

      <p className="mt-3 border-t border-dashed border-black pt-2 text-center text-[10px]">
        شكراً لتعاملكم مع Tars POS
      </p>
    </div>
  );
}

export default InvoiceReceiptPrint;
