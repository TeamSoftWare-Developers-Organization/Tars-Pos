import React, { useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Printer,
  Users,
  Wallet,
} from "lucide-react";
import {
  type ActiveTreasuryPrintDocument,
  type PrintPaperLayout,
  TreasuryAndCustomerPrint,
  triggerDocumentPrint,
} from "../components/print/TreasuryAndCustomerPrint";
import type { TreasuryCustomersAdapter } from "../services/customer-statement.adapter";

interface CustomerSummary {
  id: number;
  name: string;
  phone?: string | null;
  currentDebt: string;
  creditLimit: string;
}

interface SupplierSummary {
  id: number;
  name: string;
  currentBalance: string;
}

interface TreasurySummary {
  id: number;
  code: string;
  name: string;
  type: string;
  balance: string;
}

interface TreasuryAndCustomersPageProps {
  adapter?: TreasuryCustomersAdapter;
  initialCustomers?: CustomerSummary[];
  initialSuppliers?: SupplierSummary[];
  initialTreasuries?: TreasurySummary[];
  shopName?: string;
}

export function TreasuryAndCustomersPage({
  adapter,
  initialCustomers = [],
  initialSuppliers = [],
  initialTreasuries = [],
  shopName = "Tars POS — تَرس",
}: TreasuryAndCustomersPageProps) {
  const [customersList, setCustomersList] =
    useState<CustomerSummary[]>(initialCustomers);
  const [suppliersList, setSuppliersList] =
    useState<SupplierSummary[]>(initialSuppliers);
  const [treasuriesList, setTreasuriesList] =
    useState<TreasurySummary[]>(initialTreasuries);

  // نموذج سند قبض
  const [rvCustomerId, setRvCustomerId] = useState<number | "">("");
  const [rvMethod, setRvMethod] = useState<"cash" | "bank_transfer" | "card">("cash");
  const [rvAmount, setRvAmount] = useState("0.00");
  const [rvRef, setRvRef] = useState("");
  const [rvDesc, setRvDesc] = useState("");

  // نموذج سند صرف
  const [pvPurpose, setPvPurpose] = useState<"supplier_payment" | "operating_expense">(
    "supplier_payment"
  );
  const [pvSupplierId, setPvSupplierId] = useState<number | "">("");
  const [pvExpenseCategory, setPvExpenseCategory] = useState("");
  const [pvMethod, setPvMethod] = useState<"cash" | "bank_transfer" | "card">("cash");
  const [pvAmount, setPvAmount] = useState("0.00");
  const [pvRef, setPvRef] = useState("");
  const [pvDesc, setPvDesc] = useState("");

  // حالة الطباعة الموحدة
  const [activePrintDoc, setActivePrintDoc] =
    useState<ActiveTreasuryPrintDocument | null>(null);
  const [printLayout, setPrintLayout] = useState<PrintPaperLayout>("a4");

  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const reloadAll = async () => {
    if (!adapter) return;
    const [c, s, t] = await Promise.all([
      adapter.loadCustomers(),
      adapter.loadSuppliers(),
      adapter.loadTreasuries(),
    ]);
    setCustomersList(c);
    setSuppliersList(s);
    setTreasuriesList(t);
  };

  const handlePrintCustomerStatement = async (customer: CustomerSummary) => {
    setErrorMsg(null);
    try {
      const lines = adapter
        ? await adapter.loadCustomerStatement(customer.id)
        : [];
      setPrintLayout("a4");
      setActivePrintDoc({
        kind: "customer_statement",
        printedAt: new Date().toLocaleString("ar-EG"),
        customerName: customer.name,
        customerPhone: customer.phone,
        currentDebt: customer.currentDebt,
        creditLimit: customer.creditLimit,
        lines,
      });
      triggerDocumentPrint();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCreateReceiptVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adapter) return setErrorMsg("لم يتم ربط محوّل قاعدة البيانات (adapter).");
    if (!rvCustomerId) return setErrorMsg("يرجى اختيار العميل أولاً.");

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const customer = customersList.find((c) => c.id === Number(rvCustomerId));
      const res = await adapter.createReceiptVoucher({
        customerId: Number(rvCustomerId),
        paymentMethodCode: rvMethod,
        amount: rvAmount,
        referenceNumber: rvRef.trim() || null,
        description: rvDesc.trim() || null,
      });
      await reloadAll();
      setStatusMsg(
        `تم إصدار سند القبض ${res.voucher.voucherNumber} بنجاح (الرصيد المتبقي: ${res.updatedCustomerDebt ?? "0.00"}).`
      );
      setPrintLayout("a4");
      setActivePrintDoc({
        kind: "receipt_voucher",
        voucherNumber: res.voucher.voucherNumber,
        dateTime: new Date().toLocaleString("ar-EG"),
        customerName: customer?.name ?? `عميل #${rvCustomerId}`,
        amount: res.voucher.amount,
        paymentMethodName: rvMethod === "cash" ? "كاش" : rvMethod === "bank_transfer" ? "تحويل بنكي" : "بطاقة",
        treasuryAccountName: res.treasuryAccountCode,
        referenceNumber: res.voucher.referenceNumber,
        remainingDebtAfter: res.updatedCustomerDebt,
        description: res.voucher.description,
      });
      setRvAmount("0.00");
      setRvRef("");
      setRvDesc("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePaymentVoucher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adapter) return setErrorMsg("لم يتم ربط محوّل قاعدة البيانات (adapter).");

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const supplier = suppliersList.find((s) => s.id === Number(pvSupplierId));
      const res = await adapter.createPaymentVoucher({
        purpose: pvPurpose,
        supplierId: pvPurpose === "supplier_payment" && pvSupplierId ? Number(pvSupplierId) : null,
        expenseCategory: pvPurpose === "operating_expense" ? pvExpenseCategory : null,
        paymentMethodCode: pvMethod,
        amount: pvAmount,
        referenceNumber: pvRef.trim() || null,
        description: pvDesc.trim() || null,
      });
      await reloadAll();
      setStatusMsg(
        `تم إصدار سند الصرف ${res.voucher.voucherNumber} بنجاح (رصيد الخزينة بعد الصرف: ${res.treasuryBalanceAfter}).`
      );
      setPrintLayout("a4");
      setActivePrintDoc({
        kind: "payment_voucher",
        voucherNumber: res.voucher.voucherNumber,
        dateTime: new Date().toLocaleString("ar-EG"),
        payeeName:
          pvPurpose === "supplier_payment"
            ? supplier?.name ?? `مورد #${pvSupplierId}`
            : pvExpenseCategory || "مصروف تشغيلي",
        purposeLabel: pvPurpose === "supplier_payment" ? "سداد مورد" : "مصروف تشغيلي",
        amount: res.voucher.amount,
        paymentMethodName: pvMethod === "cash" ? "كاش" : pvMethod === "bank_transfer" ? "تحويل بنكي" : "بطاقة",
        treasuryAccountName: res.treasuryAccountCode,
        referenceNumber: res.voucher.referenceNumber,
        description: res.voucher.description,
      });
      setPvAmount("0.00");
      setPvRef("");
      setPvDesc("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* أرصدة الخزائن المفصولة */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {treasuriesList.map((t) => (
          <div
            key={t.id}
            className="flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900"
          >
            <div className="flex items-center gap-2">
              <Wallet className="h-5 w-5 text-amber-600" />
              <div>
                <p className="text-sm font-extrabold">{t.name}</p>
                <p className="text-xs text-slate-500">{t.code}</p>
              </div>
            </div>
            <span className="font-mono text-xl font-black text-emerald-700 dark:text-emerald-400">
              {t.balance}
            </span>
          </div>
        ))}
      </div>

      {statusMsg && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
          {activePrintDoc && (
            <button
              type="button"
              onClick={() => triggerDocumentPrint(50)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>طباعة السند</span>
            </button>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* نماذج سند القبض وسند الصرف */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* سند قبض */}
        <form
          onSubmit={handleCreateReceiptVoucher}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 font-extrabold text-emerald-700 dark:text-emerald-400">
            <ArrowDownLeft className="h-5 w-5" />
            <span>إصدار سند قبض (تحصيل مديونية عميل)</span>
          </div>

          <select
            required
            value={rvCustomerId}
            onChange={(e) => setRvCustomerId(e.target.value ? Number(e.target.value) : "")}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">اختر العميل</option>
            {customersList.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} — دين: {c.currentDebt}
              </option>
            ))}
          </select>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={rvMethod}
              onChange={(e) =>
                setRvMethod(e.target.value as "cash" | "bank_transfer" | "card")
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="cash">كاش (خزينة الكاش)</option>
              <option value="bank_transfer">تحويل بنكي / إنستاباي</option>
              <option value="card">بطاقة بنكية</option>
            </select>
            <input
              type="number"
              step="0.01"
              required
              value={rvAmount}
              onChange={(e) => setRvAmount(e.target.value)}
              placeholder="المبلغ"
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm font-bold dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          {rvMethod !== "cash" && (
            <input
              type="text"
              required
              value={rvRef}
              onChange={(e) => setRvRef(e.target.value)}
              placeholder="رقم مرجع التحويل / الإيصال (إلزامي)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          )}

          <input
            type="text"
            value={rvDesc}
            onChange={(e) => setRvDesc(e.target.value)}
            placeholder="البيان / ملاحظات (اختياري)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-emerald-600 py-2.5 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-50"
          >
            اعتماد سند القبض
          </button>
        </form>

        {/* سند صرف */}
        <form
          onSubmit={handleCreatePaymentVoucher}
          className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="flex items-center gap-2 font-extrabold text-rose-700 dark:text-rose-400">
            <ArrowUpRight className="h-5 w-5" />
            <span>إصدار سند صرف (مورد أو مصروف تشغيلي)</span>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={pvPurpose}
              onChange={(e) =>
                setPvPurpose(
                  e.target.value as "supplier_payment" | "operating_expense"
                )
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="supplier_payment">سداد مستحقات مورد</option>
              <option value="operating_expense">مصروف تشغيلي</option>
            </select>

            {pvPurpose === "supplier_payment" ? (
              <select
                required
                value={pvSupplierId}
                onChange={(e) =>
                  setPvSupplierId(e.target.value ? Number(e.target.value) : "")
                }
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="">اختر المورد</option>
                {suppliersList.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} — مستحق: {s.currentBalance}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                required
                value={pvExpenseCategory}
                onChange={(e) => setPvExpenseCategory(e.target.value)}
                placeholder="بند المصروف (إيجار، كهرباء...)"
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            )}
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              value={pvMethod}
              onChange={(e) =>
                setPvMethod(e.target.value as "cash" | "bank_transfer" | "card")
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="cash">كاش (خزينة الكاش)</option>
              <option value="bank_transfer">تحويل بنكي</option>
              <option value="card">بطاقة بنكية</option>
            </select>
            <input
              type="number"
              step="0.01"
              required
              value={pvAmount}
              onChange={(e) => setPvAmount(e.target.value)}
              placeholder="المبلغ"
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm font-bold dark:border-slate-700 dark:bg-slate-950"
            />
          </div>

          {pvMethod !== "cash" && (
            <input
              type="text"
              required
              value={pvRef}
              onChange={(e) => setPvRef(e.target.value)}
              placeholder="رقم مرجع التحويل / الإيصال (إلزامي)"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          )}

          <input
            type="text"
            value={pvDesc}
            onChange={(e) => setPvDesc(e.target.value)}
            placeholder="البيان / ملاحظات (اختياري)"
            className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />

          <button
            type="submit"
            disabled={busy}
            className="w-full rounded-xl bg-rose-600 py-2.5 text-sm font-extrabold text-white hover:bg-rose-700 disabled:opacity-50"
          >
            اعتماد سند الصرف
          </button>
        </form>
      </div>

      {/* جدول العملاء وطباعة كشف الحساب */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 font-extrabold">
          <Users className="h-5 w-5 text-amber-600" />
          <span>العملاء والمديونيات ({customersList.length})</span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-right text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                <th className="py-2">العميل</th>
                <th className="py-2">المديونية الحالية</th>
                <th className="py-2">سقف الائتمان</th>
                <th className="py-2">كشف الحساب</th>
              </tr>
            </thead>
            <tbody>
              {customersList.map((c) => (
                <tr key={c.id} className="border-b border-slate-100 dark:border-slate-800/50">
                  <td className="py-2 font-semibold">{c.name}</td>
                  <td className="py-2 font-mono font-bold text-rose-600">{c.currentDebt}</td>
                  <td className="py-2 font-mono">{c.creditLimit}</td>
                  <td className="py-2">
                    <button
                      type="button"
                      onClick={() => handlePrintCustomerStatement(c)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                    >
                      <Printer className="h-3.5 w-3.5" />
                      <span>طباعة كشف حساب (A4)</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* مكون الطباعة الموحد للسندات وكشف الحساب */}
      <TreasuryAndCustomerPrint
        activeDocument={activePrintDoc}
        layout={printLayout}
        shopName={shopName}
      />
    </div>
  );
}

export default TreasuryAndCustomersPage;
