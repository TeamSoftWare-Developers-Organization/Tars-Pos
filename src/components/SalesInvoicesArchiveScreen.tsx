import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Eye,
  FileText,
  Printer,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import type {
  SalesArchiveResponse,
  SalesInvoiceDetailsDto,
} from "../tauri-types";
import {
  getSalesInvoiceDetails,
  getSalesInvoicesArchive,
} from "../services/tauriApi";
import { InvoiceReceiptPrint } from "./print/InvoiceReceiptPrint";

interface SalesInvoicesArchiveScreenProps {
  onNavigateToReturn?: (invoiceId: number) => void;
}

export const SalesInvoicesArchiveScreen: React.FC<
  SalesInvoicesArchiveScreenProps
> = ({ onNavigateToReturn }) => {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<
    "all" | "completed" | "partial" | "credit"
  >("all");
  const [paymentMethod, setPaymentMethod] = useState<
    "all" | "cash" | "bank_transfer" | "credit"
  >("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 10;

  const [archive, setArchive] = useState<SalesArchiveResponse>({
    items: [],
    totalCount: 0,
    page: 1,
    pageSize: 10,
  });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDetails, setSelectedDetails] =
    useState<SalesInvoiceDetailsDto | null>(null);

  const loadArchive = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getSalesInvoicesArchive({
        search,
        status,
        paymentMethod,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        page,
        pageSize,
      });
      setArchive(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [search, status, paymentMethod, fromDate, toDate, page]);

  useEffect(() => {
    loadArchive();
  }, [loadArchive]);

  const totalPages = Math.max(1, Math.ceil(archive.totalCount / pageSize));

  const handleOpenDetails = async (invoiceId: number) => {
    setError(null);
    try {
      const details = await getSalesInvoiceDetails(invoiceId);
      setSelectedDetails(details);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Filters Bar */}
      <div className="no-print grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 md:grid-cols-6">
        <div className="relative md:col-span-2">
          <Search className="absolute right-3 top-3 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="بحث برقم الفاتورة أو اسم العميل..."
            className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-9 pl-3 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
        </div>

        <select
          value={status}
          onChange={(e) => {
            setStatus(
              e.target.value as "all" | "completed" | "partial" | "credit"
            );
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="all">كل الحالات</option>
          <option value="completed">مكتملة</option>
          <option value="partial">جزئية</option>
          <option value="credit">آجلة بالكامل</option>
        </select>

        <select
          value={paymentMethod}
          onChange={(e) => {
            setPaymentMethod(
              e.target.value as "all" | "cash" | "bank_transfer" | "credit"
            );
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
        >
          <option value="all">كل طرق الدفع</option>
          <option value="cash">كاش</option>
          <option value="bank_transfer">تحويل بنكي</option>
          <option value="credit">آجل</option>
        </select>

        <input
          type="date"
          value={fromDate}
          onChange={(e) => {
            setFromDate(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          title="من تاريخ"
        />
        <input
          type="date"
          value={toDate}
          onChange={(e) => {
            setToDate(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          title="إلى تاريخ"
        />
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Archive Table */}
      <div className="no-print overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
              <tr>
                <th className="px-4 py-3">رقم الفاتورة</th>
                <th className="px-4 py-3">العميل</th>
                <th className="px-4 py-3">طريقة الدفع</th>
                <th className="px-4 py-3">الإجمالي</th>
                <th className="px-4 py-3">المدفوع</th>
                <th className="px-4 py-3">الآجل</th>
                <th className="px-4 py-3">التاريخ</th>
                <th className="px-4 py-3">إجراءات</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {loading ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    جاري تحميل فواتير البيع...
                  </td>
                </tr>
              ) : archive.items.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-400">
                    لا توجد فواتير مطابقة لمعايير البحث.
                  </td>
                </tr>
              ) : (
                archive.items.map((row) => (
                  <tr
                    key={row.id}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                  >
                    <td className="px-4 py-3 font-mono font-bold text-slate-900 dark:text-white">
                      {row.invoiceNumber}
                    </td>
                    <td className="px-4 py-3">
                      {row.customerName || "عميل نقدي عام"}
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold">
                      {row.paymentSummary}
                    </td>
                    <td className="px-4 py-3 font-bold text-amber-600 dark:text-amber-400">
                      {row.totalAmount} د.ل
                    </td>
                    <td className="px-4 py-3 text-emerald-700 dark:text-emerald-400">
                      {row.paidAmount} د.ل
                    </td>
                    <td className="px-4 py-3 text-rose-600 dark:text-rose-400">
                      {row.remainingAmount} د.ل
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-500">
                      {new Date(row.createdAt).toLocaleString("ar-EG")}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenDetails(row.id)}
                          className="flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                        >
                          <Eye className="h-3.5 w-3.5" />
                          <span>تفاصيل</span>
                        </button>
                        {onNavigateToReturn && (
                          <button
                            type="button"
                            onClick={() => onNavigateToReturn(row.id)}
                            className="flex items-center gap-1 rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-bold text-amber-800 hover:bg-amber-200 dark:bg-amber-950/60 dark:text-amber-300"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>مرتجع</span>
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs font-bold dark:border-slate-800">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <ChevronRight className="h-4 w-4" />
            <span>السابق</span>
          </button>
          <span>
            صفحة {page} من {totalPages} (إجمالي: {archive.totalCount} فاتورة)
          </span>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="flex items-center gap-1 rounded-lg px-3 py-1.5 hover:bg-slate-100 disabled:opacity-40 dark:hover:bg-slate-800"
          >
            <span>التالي</span>
            <ChevronLeft className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Invoice Details Modal */}
      {selectedDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="no-print flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2 font-bold">
                <FileText className="h-5 w-5 text-amber-600" />
                <span>تفاصيل الفاتورة {selectedDetails.invoiceNumber}</span>
              </div>
              <button
                type="button"
                onClick={() => setSelectedDetails(null)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800">
                <div>
                  العميل:{" "}
                  <strong>
                    {selectedDetails.customerName || "عميل نقدي عام"}
                  </strong>
                </div>
                <div>
                  التاريخ:{" "}
                  <strong>
                    {new Date(selectedDetails.createdAt).toLocaleString("ar-EG")}
                  </strong>
                </div>
                <div>
                  الحالة: <strong>{selectedDetails.status}</strong>
                </div>
                {selectedDetails.dueDate && (
                  <div>
                    تاريخ الاستحقاق:{" "}
                    <strong>
                      {new Date(selectedDetails.dueDate).toLocaleDateString(
                        "ar-EG"
                      )}
                    </strong>
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                {selectedDetails.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex justify-between border-b border-slate-100 py-1.5 text-xs dark:border-slate-800"
                  >
                    <span>
                      {item.productName} ({item.quantity} × {item.unitPrice})
                    </span>
                    <strong>{item.lineTotal} د.ل</strong>
                  </div>
                ))}
              </div>

              <div className="flex justify-between border-t border-slate-200 pt-2 font-extrabold dark:border-slate-800">
                <span>الإجمالي النهائي: {selectedDetails.totalAmount} د.ل</span>
                <span>المدفوع: {selectedDetails.paidAmount} د.ل</span>
                <span>المتبقي: {selectedDetails.remainingAmount} د.ل</span>
              </div>
            </div>

            <div className="no-print mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => window.print()}
                className="flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-sky-700"
              >
                <Printer className="h-4 w-4" />
                <span>طباعة الفاتورة</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedDetails(null)}
                className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-bold dark:border-slate-700"
              >
                إغلاق
              </button>
            </div>
          </div>
        </div>
      )}

      {selectedDetails && (
        <InvoiceReceiptPrint
          data={{
            invoiceNumber: selectedDetails.invoiceNumber,
            dateTime: selectedDetails.createdAt,
            customerName: selectedDetails.customerName ?? "عميل نقدي عام",
            items: selectedDetails.items.map((item) => ({
              productName: item.productName,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              lineTotal: item.lineTotal,
            })),
            subtotal: selectedDetails.totalAmount,
            discountAmount: "0.00",
            taxAmount: "0.00",
            totalAmount: selectedDetails.totalAmount,
            cashPaid: selectedDetails.paidAmount,
            bankTransferPaid: "0.00",
            bankTransferRef: null,
            cardPaid: "0.00",
            cardRef: null,
            remainingCredit: selectedDetails.remainingAmount,
          }}
        />
      )}
    </div>
  );
};
