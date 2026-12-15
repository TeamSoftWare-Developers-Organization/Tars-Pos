import React from "react";

export type PrintPaperLayout = "a4" | "80mm";

export interface ReceiptVoucherPrintDoc {
  kind: "receipt_voucher";
  voucherNumber: string;
  dateTime: string;
  customerName: string;
  amount: string;
  paymentMethodName: string;
  treasuryAccountName: string;
  referenceNumber?: string | null;
  remainingDebtAfter?: string | null;
  description?: string | null;
}

export interface PaymentVoucherPrintDoc {
  kind: "payment_voucher";
  voucherNumber: string;
  dateTime: string;
  payeeName: string;
  purposeLabel: string;
  amount: string;
  paymentMethodName: string;
  treasuryAccountName: string;
  referenceNumber?: string | null;
  description?: string | null;
}

export interface CustomerStatementLine {
  date: string;
  reference: string;
  description: string;
  debit: string;
  credit: string;
  balanceAfter: string;
}

export interface CustomerStatementPrintDoc {
  kind: "customer_statement";
  printedAt: string;
  customerName: string;
  customerPhone?: string | null;
  currentDebt: string;
  creditLimit: string;
  lines: CustomerStatementLine[];
}

export type ActiveTreasuryPrintDocument =
  | ReceiptVoucherPrintDoc
  | PaymentVoucherPrintDoc
  | CustomerStatementPrintDoc;

interface TreasuryAndCustomerPrintProps {
  activeDocument: ActiveTreasuryPrintDocument | null;
  layout?: PrintPaperLayout;
  shopName?: string;
}

/**
 * دالة مساعدة لتشغيل نافذة الطباعة مباشرة بعد تحديث DOM
 */
export function triggerDocumentPrint(delayMs = 120): void {
  setTimeout(() => {
    window.print();
  }, delayMs);
}

/**
 * مكون الطباعة الموحّد لسندات القبض، سندات الصرف، وكشف حساب العميل
 * يعرض مستنداً نشطاً واحداً فقط في وضع الطباعة (.print-only-sheet) لمنع التداخل.
 */
export function TreasuryAndCustomerPrint({
  activeDocument,
  layout = "a4",
  shopName = "Tars POS — تَرس",
}: TreasuryAndCustomerPrintProps) {
  if (!activeDocument) return null;

  const sheetClass =
    layout === "80mm"
      ? "print-only-sheet receipt-80mm"
      : "print-only-sheet report-a4";

  return (
    <div className={sheetClass} dir="rtl">
      {/* ترويسة موحدة */}
      <div className="border-b-2 border-black pb-2 text-center">
        <h1 className="text-lg font-black">{shopName}</h1>
        <p className="text-xs font-bold">
          {activeDocument.kind === "receipt_voucher"
            ? "سند قبض نقدي / بنكي"
            : activeDocument.kind === "payment_voucher"
              ? "سند صرف نقدي / بنكي"
              : "كشف حساب عميل تفصيلي"}
        </p>
      </div>

      {/* 1. سند قبض */}
      {activeDocument.kind === "receipt_voucher" && (
        <div className="mt-3 space-y-2 text-xs">
          <div className="flex justify-between">
            <span>رقم السند:</span>
            <span className="font-mono font-bold">{activeDocument.voucherNumber}</span>
          </div>
          <div className="flex justify-between">
            <span>التاريخ:</span>
            <span>{activeDocument.dateTime}</span>
          </div>
          <div className="flex justify-between">
            <span>استلمنا من السيد/العميل:</span>
            <span className="font-bold">{activeDocument.customerName}</span>
          </div>
          <div className="flex justify-between border-y border-black py-1.5 text-sm font-black">
            <span>المبلغ المقبوض:</span>
            <span className="font-mono">{activeDocument.amount}</span>
          </div>
          <div className="flex justify-between">
            <span>طريقة الدفع / الخزينة:</span>
            <span>
              {activeDocument.paymentMethodName} ({activeDocument.treasuryAccountName})
            </span>
          </div>
          {activeDocument.referenceNumber && (
            <div className="flex justify-between">
              <span>رقم المرجع:</span>
              <span className="font-mono">{activeDocument.referenceNumber}</span>
            </div>
          )}
          {activeDocument.remainingDebtAfter && (
            <div className="flex justify-between font-bold">
              <span>الرصيد المتبقي على العميل بعد السند:</span>
              <span className="font-mono">{activeDocument.remainingDebtAfter}</span>
            </div>
          )}
          {activeDocument.description && (
            <p className="border-t border-dashed border-black pt-2">
              البيان: {activeDocument.description}
            </p>
          )}
        </div>
      )}

      {/* 2. سند صرف */}
      {activeDocument.kind === "payment_voucher" && (
        <div className="mt-3 space-y-2 text-xs">
          <div className="flex justify-between">
            <span>رقم السند:</span>
            <span className="font-mono font-bold">{activeDocument.voucherNumber}</span>
          </div>
          <div className="flex justify-between">
            <span>التاريخ:</span>
            <span>{activeDocument.dateTime}</span>
          </div>
          <div className="flex justify-between">
            <span>صُرف إلى:</span>
            <span className="font-bold">{activeDocument.payeeName}</span>
          </div>
          <div className="flex justify-between">
            <span>الغرض:</span>
            <span>{activeDocument.purposeLabel}</span>
          </div>
          <div className="flex justify-between border-y border-black py-1.5 text-sm font-black">
            <span>المبلغ المصروف:</span>
            <span className="font-mono">{activeDocument.amount}</span>
          </div>
          <div className="flex justify-between">
            <span>قناة الصرف:</span>
            <span>
              {activeDocument.paymentMethodName} ({activeDocument.treasuryAccountName})
            </span>
          </div>
          {activeDocument.referenceNumber && (
            <div className="flex justify-between">
              <span>رقم المرجع:</span>
              <span className="font-mono">{activeDocument.referenceNumber}</span>
            </div>
          )}
          {activeDocument.description && (
            <p className="border-t border-dashed border-black pt-2">
              البيان: {activeDocument.description}
            </p>
          )}
        </div>
      )}

      {/* 3. كشف حساب عميل */}
      {activeDocument.kind === "customer_statement" && (
        <div className="mt-3 space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-2 rounded border border-black p-2">
            <div>
              <span className="font-bold">العميل: </span>
              <span>{activeDocument.customerName}</span>
            </div>
            <div>
              <span className="font-bold">تاريخ الطباعة: </span>
              <span>{activeDocument.printedAt}</span>
            </div>
            <div>
              <span className="font-bold">المديونية الحالية: </span>
              <span className="font-mono font-bold">{activeDocument.currentDebt}</span>
            </div>
            <div>
              <span className="font-bold">سقف الائتمان: </span>
              <span className="font-mono">{activeDocument.creditLimit}</span>
            </div>
          </div>

          <table className="w-full border-collapse border border-black text-right text-[11px]">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-black p-1.5">التاريخ</th>
                <th className="border border-black p-1.5">المرجع</th>
                <th className="border border-black p-1.5">البيان</th>
                <th className="border border-black p-1.5">مدين</th>
                <th className="border border-black p-1.5">دائن</th>
                <th className="border border-black p-1.5">الرصيد</th>
              </tr>
            </thead>
            <tbody>
              {activeDocument.lines.map((line, idx) => (
                <tr key={idx}>
                  <td className="border border-black p-1.5">{line.date}</td>
                  <td className="border border-black p-1.5 font-mono">{line.reference}</td>
                  <td className="border border-black p-1.5">{line.description}</td>
                  <td className="border border-black p-1.5 font-mono">{line.debit}</td>
                  <td className="border border-black p-1.5 font-mono">{line.credit}</td>
                  <td className="border border-black p-1.5 font-mono font-bold">
                    {line.balanceAfter}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* توقيعات أسفل المستند */}
      <div className="mt-6 grid grid-cols-2 gap-6 border-t border-dashed border-black pt-3 text-center text-[11px]">
        <div>توقيع المستلم</div>
        <div>توقيع المحاسب / الكاشير</div>
      </div>
    </div>
  );
}

export default TreasuryAndCustomerPrint;
