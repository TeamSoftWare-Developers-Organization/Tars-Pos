import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  FileText,
  Landmark,
  Receipt,
  Users,
  X,
} from "lucide-react";
import type {
  CustomerDebtDto,
  CustomerStatementEntryDto,
  OpenShiftDto,
} from "../tauri-types";
import {
  createCustomerReceipt,
  getCustomerStatement,
} from "../services/tauriApi";

interface CustomerDebtsScreenProps {
  openShift: OpenShiftDto | null;
  customers: CustomerDebtDto[];
  onRefreshData: () => Promise<void>;
}

export const CustomerDebtsScreen: React.FC<CustomerDebtsScreenProps> = ({
  openShift,
  customers,
  onRefreshData,
}) => {
  const [onlyDebtors, setOnlyDebtors] = useState(true);
  const [selectedCustomer, setSelectedCustomer] =
    useState<CustomerDebtDto | null>(null);
  const [statement, setStatement] = useState<CustomerStatementEntryDto[]>([]);
  const [loadingStatement, setLoadingStatement] = useState(false);

  // Receipt modal state
  const [receiptModalCustomer, setReceiptModalCustomer] =
    useState<CustomerDebtDto | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<"cash" | "bank_transfer">(
    "cash"
  );
  const [amount, setAmount] = useState("");
  const [referenceNumber, setReferenceNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const displayedCustomers = useMemo(() => {
    if (!onlyDebtors) return customers;
    return customers.filter((c) => Number(c.currentDebt) > 0);
  }, [customers, onlyDebtors]);

  const totalReceivables = useMemo(
    () =>
      customers.reduce((sum, c) => sum + Number(c.currentDebt), 0),
    [customers]
  );

  const handleOpenStatement = async (customer: CustomerDebtDto) => {
    setSelectedCustomer(customer);
    setLoadingStatement(true);
    try {
      const data = await getCustomerStatement(customer.id);
      setStatement(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStatement(false);
    }
  };

  const handleOpenReceiptModal = (customer: CustomerDebtDto) => {
    setError(null);
    setReceiptModalCustomer(customer);
    setPaymentMethod("cash");
    setAmount(customer.currentDebt);
    setReferenceNumber("");
    setNotes("");
  };

  const handleSubmitReceipt = async () => {
    if (!receiptModalCustomer) return;
    setError(null);
    setSuccessMsg(null);

    if (!openShift || openShift.status !== "open") {
      setError("لا توجد وردية مفتوحة! يرجى فتح وردية قبل إصدار سند قبض.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await createCustomerReceipt({
        customerId: receiptModalCustomer.id,
        paymentMethodCode: paymentMethod,
        amount,
        referenceNumber:
          paymentMethod === "bank_transfer" ? referenceNumber.trim() : null,
        notes: notes.trim() || null,
        dailyClosingId: openShift.id,
      });

      setSuccessMsg(
        `تم إصدار سند القبض ${res.receiptNumber} بمبلغ ${res.amount} ج.م. الرصيد المتبقي على العميل: ${res.newCustomerDebt} ج.م`
      );
      setReceiptModalCustomer(null);
      await onRefreshData();
      if (selectedCustomer?.id === receiptModalCustomer.id) {
        const refreshed = await getCustomerStatement(receiptModalCustomer.id);
        setStatement(refreshed);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top KPI & Filter */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
            <Users className="h-6 w-6" />
          </div>
          <div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              إجمالي مديونيات العملاء (الذمم المدينة)
            </p>
            <p className="text-2xl font-extrabold text-slate-900 dark:text-white">
              {totalReceivables.toFixed(2)} ج.م
            </p>
          </div>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-sm font-bold text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
          <input
            type="checkbox"
            checked={onlyDebtors}
            onChange={(e) => setOnlyDebtors(e.target.checked)}
            className="h-4 w-4 accent-amber-600"
          />
          <span>عرض المدينين فقط</span>
        </label>
      </div>

      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && !receiptModalCustomer && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Debtors List */}
        <div className="space-y-3 lg:col-span-7">
          {displayedCustomers.length === 0 ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center text-slate-500 dark:border-slate-800 dark:bg-slate-900">
              لا توجد مديونيات مطابقة للعرض.
            </div>
          ) : (
            displayedCustomers.map((customer) => (
              <div
                key={customer.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
              >
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {customer.name}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    {customer.phone || "بدون هاتف"}{" "}
                    {customer.vehicleInfo ? `• ${customer.vehicleInfo}` : ""}
                  </p>
                  <div className="mt-2 flex flex-wrap gap-3 text-xs">
                    <span className="rounded-lg bg-rose-50 px-2.5 py-1 font-bold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                      الدين الحالي: {customer.currentDebt} ج.م
                    </span>
                    <span className="rounded-lg bg-slate-100 px-2.5 py-1 font-semibold text-slate-700 dark:bg-slate-800 dark:text-slate-300">
                      حد الائتمان: {customer.creditLimit} ج.م
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleOpenStatement(customer)}
                    className="flex items-center gap-1.5 rounded-xl border border-slate-300 px-4 py-3 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <FileText className="h-4 w-4" />
                    <span>كشف حساب</span>
                  </button>
                  <button
                    type="button"
                    disabled={Number(customer.currentDebt) <= 0}
                    onClick={() => handleOpenReceiptModal(customer)}
                    className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-3 text-xs font-bold text-white shadow hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Receipt className="h-4 w-4" />
                    <span>سند قبض</span>
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Customer Statement Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <h3 className="border-b border-slate-200 pb-3 text-base font-bold text-slate-900 dark:border-slate-800 dark:text-white">
            {selectedCustomer
              ? `كشف حساب: ${selectedCustomer.name}`
              : "كشف حساب العميل"}
          </h3>

          {!selectedCustomer ? (
            <p className="py-10 text-center text-sm text-slate-400">
              اضغط على "كشف حساب" بجانب أي عميل لعرض الفواتير وسندات القبض
            </p>
          ) : loadingStatement ? (
            <p className="py-10 text-center text-sm text-slate-400">
              جاري تحميل كشف الحساب...
            </p>
          ) : statement.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              لا توجد حركات مسجلة لهذا العميل.
            </p>
          ) : (
            <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto">
              {statement.map((entry, idx) => (
                <div
                  key={`${entry.referenceNumber}-${idx}`}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {entry.entryType === "invoice"
                        ? "فاتورة آجلة"
                        : "سند قبض"}{" "}
                      ({entry.referenceNumber})
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {new Date(entry.createdAt).toLocaleString("ar-EG")}
                    </p>
                  </div>
                  <div className="text-left font-bold">
                    {Number(entry.debit) > 0 && (
                      <span className="text-rose-600 dark:text-rose-400">
                        +{entry.debit} مدين
                      </span>
                    )}
                    {Number(entry.credit) > 0 && (
                      <span className="text-emerald-600 dark:text-emerald-400">
                        -{entry.credit} سداد ({entry.paymentMethod})
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Create Receipt Modal */}
      {receiptModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                سند قبض جديد — {receiptModalCustomer.name}
              </h3>
              <button
                type="button"
                onClick={() => setReceiptModalCustomer(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              {error && (
                <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300">
                  {error}
                </div>
              )}

              <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800">
                الدين الحالي على العميل:{" "}
                <strong className="text-rose-600 dark:text-rose-400">
                  {receiptModalCustomer.currentDebt} ج.م
                </strong>
              </div>

              <div>
                <label className="mb-2 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  طريقة التحصيل
                </label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("cash")}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-3.5 text-sm font-bold ${
                      paymentMethod === "cash"
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    <Banknote className="h-5 w-5" />
                    <span>كاش (للدرج)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("bank_transfer")}
                    className={`flex items-center justify-center gap-2 rounded-xl border py-3.5 text-sm font-bold ${
                      paymentMethod === "bank_transfer"
                        ? "border-sky-600 bg-sky-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    }`}
                  >
                    <Landmark className="h-5 w-5" />
                    <span>تحويل بنكي</span>
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  المبلغ المسدد *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-lg font-bold dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </div>

              {paymentMethod === "bank_transfer" && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-sky-700 dark:text-sky-300">
                    رقم مرجع التحويل *
                  </label>
                  <input
                    type="text"
                    value={referenceNumber}
                    onChange={(e) => setReferenceNumber(e.target.value)}
                    placeholder="رقم العملية البنكية أو إنستاباي"
                    className="w-full rounded-xl border border-sky-300 bg-white px-4 py-2.5 text-sm font-semibold dark:border-sky-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                  ملاحظات (اختياري)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm dark:border-slate-600 dark:bg-slate-800 dark:text-white"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setReceiptModalCustomer(null)}
                  className="rounded-xl border border-slate-300 px-5 py-3 text-sm font-bold text-slate-700 dark:border-slate-600 dark:text-slate-200"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitReceipt}
                  className="rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
                >
                  {submitting ? "جاري الحفظ..." : "اعتماد سند القبض"}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
