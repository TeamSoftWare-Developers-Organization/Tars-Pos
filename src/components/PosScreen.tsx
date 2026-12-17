import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Banknote,
  CheckCircle2,
  CreditCard,
  Landmark,
  Lock,
  Minus,
  Plus,
  Printer,
  Search,
  ShoppingCart,
  Trash2,
  UserCheck,
} from "lucide-react";
import {
  InvoiceReceiptPrint,
  type InvoiceReceiptPrintData,
} from "./print/InvoiceReceiptPrint";
import type {
  CreateSalesInvoiceResult,
  CustomerDebtDto,
  DailyClosingSummary,
  OpenShiftDto,
  PosProductDto,
  SalePaymentInput,
} from "../tauri-types";
import { createSalesInvoice, openDailyShift } from "../services/tauriApi";
import { ShiftClosingModal } from "./ShiftClosingModal";

interface CartItem {
  product: PosProductDto;
  quantity: number;
  unitPrice: number;
}

interface PosScreenProps {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  customers: CustomerDebtDto[];
  defaultWarehouseId: number;
  onRefreshData: () => Promise<void>;
  onNavigateToDailyClosing?: () => void;
}

type PaymentMode = "cash" | "bank_transfer" | "credit" | "split";

export const PosScreen: React.FC<PosScreenProps> = ({
  openShift,
  products,
  customers,
  defaultWarehouseId,
  onRefreshData,
  onNavigateToDailyClosing,
}) => {
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | "">("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("cash");
  const [cashAmount, setCashAmount] = useState<string>("");
  const [bankAmount, setBankAmount] = useState<string>("");
  const [bankRef, setBankRef] = useState<string>("");
  const [discountAmount, setDiscountAmount] = useState<string>("0");
  const [notes, setNotes] = useState<string>("");

  const [openingCashInput, setOpeningCashInput] = useState<string>("1000");
  const [isClosingModalOpen, setIsClosingModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastInvoice, setLastInvoice] = useState<CreateSalesInvoiceResult | null>(
    null
  );
  const [lastClosedSummary, setLastClosedSummary] =
    useState<DailyClosingSummary | null>(null);
  const [printReceiptData, setPrintReceiptData] =
    useState<InvoiceReceiptPrintData | null>(null);

  const handlePrintCurrentInvoice = () => {
    const receiptItems = cart.map((item) => ({
      name: item.product.name,
      sku: item.product.sku,
      quantity: item.quantity,
      unit: item.product.unit || "حبة",
      unitPrice: item.unitPrice,
      lineTotal: item.quantity * item.unitPrice,
    }));
    const paymentsList: {
      methodName: string;
      amount: number;
      referenceNumber?: string;
    }[] = [];
    if (resolvedPayments.cash > 0) {
      paymentsList.push({ methodName: "كاش", amount: resolvedPayments.cash });
    }
    if (resolvedPayments.bank > 0) {
      paymentsList.push({
        methodName: "تحويل بنكي",
        amount: resolvedPayments.bank,
        referenceNumber: bankRef || undefined,
      });
    }
    setPrintReceiptData({
      shopName: "Tars POS — تَرس للزيوت والفلاتر",
      invoiceNumber:
        lastInvoice?.invoiceNumber ?? `INV-${Date.now().toString().slice(-6)}`,
      createdAt: new Date().toLocaleString("ar-EG"),
      customerName: selectedCustomer?.name ?? "عميل نقدي عام",
      items: receiptItems,
      subtotal,
      discountAmount: discountNum,
      totalAmount,
      cashAmount: resolvedPayments.cash,
      transferAmount: resolvedPayments.bank,
      creditAmount: resolvedPayments.credit,
      payments: paymentsList,
    });
    setTimeout(() => window.print(), 100);
  };

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
    );
  }, [products, search]);

  const subtotal = useMemo(
    () =>
      cart.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0),
    [cart]
  );
  const discountNum = Math.max(0, Number(discountAmount || 0));
  const totalAmount = Math.max(0, subtotal - discountNum);

  // حساب المبالغ حسب وضع الدفع المختار
  const resolvedPayments = useMemo(() => {
    if (paymentMode === "cash") {
      return { cash: totalAmount, bank: 0, credit: 0 };
    }
    if (paymentMode === "bank_transfer") {
      return { cash: 0, bank: totalAmount, credit: 0 };
    }
    if (paymentMode === "credit") {
      return { cash: 0, bank: 0, credit: totalAmount };
    }
    const c = Math.max(0, Number(cashAmount || 0));
    const b = Math.max(0, Number(bankAmount || 0));
    const rem = Math.max(0, totalAmount - (c + b));
    return { cash: c, bank: b, credit: rem };
  }, [paymentMode, totalAmount, cashAmount, bankAmount]);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) ?? null,
    [customers, selectedCustomerId]
  );

  const availableCreditNum = selectedCustomer
    ? Number(selectedCustomer.availableCredit)
    : 0;
  const isCreditOverLimit =
    resolvedPayments.credit > 0 &&
    (!selectedCustomer || resolvedPayments.credit > availableCreditNum);

  const addToCart = (product: PosProductDto) => {
    setErrorMsg(null);
    setCart((prev) => {
      const idx = prev.findIndex((i) => i.product.id === product.id);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = {
          ...updated[idx],
          quantity: updated[idx].quantity + 1,
        };
        return updated;
      }
      return [
        ...prev,
        {
          product,
          quantity: 1,
          unitPrice: Number(product.sellingPrice),
        },
      ];
    });
  };

  const updateQty = (productId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((i) =>
          i.product.id === productId
            ? { ...i, quantity: Math.max(0, i.quantity + delta) }
            : i
        )
        .filter((i) => i.quantity > 0)
    );
  };

  const handleOpenShift = async () => {
    setErrorMsg(null);
    try {
      await openDailyShift(openingCashInput || "0");
      setLastClosedSummary(null);
      await onRefreshData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCheckout = async () => {
    setErrorMsg(null);
    setLastInvoice(null);

    if (!openShift || openShift.status !== "open") {
      setErrorMsg("لا توجد وردية مفتوحة! افتح وردية أولاً قبل إصدار الفاتورة.");
      return;
    }
    if (cart.length === 0) {
      setErrorMsg("السلة فارغة. أضف صنفاً واحداً على الأقل.");
      return;
    }
    if (resolvedPayments.cash + resolvedPayments.bank > totalAmount + 0.001) {
      setErrorMsg("إجمالي المدفوعات النقدية والتحويل يتجاوز قيمة الفاتورة.");
      return;
    }
    if (resolvedPayments.bank > 0 && !bankRef.trim()) {
      setErrorMsg("الدفع بالتحويل البنكي يتطلب إدخال رقم المرجع.");
      return;
    }
    if (resolvedPayments.credit > 0 && !selectedCustomer) {
      setErrorMsg("يجب اختيار العميل لإتمام البيع الآجل.");
      return;
    }
    if (isCreditOverLimit) {
      setErrorMsg(
        `المبلغ الآجل (${resolvedPayments.credit.toFixed(2)}) يتجاوز حد الائتمان المتاح للعميل (${availableCreditNum.toFixed(2)}).`
      );
      return;
    }

    const payments: SalePaymentInput[] = [];
    if (resolvedPayments.cash > 0) {
      payments.push({
        paymentMethodCode: "cash",
        amount: resolvedPayments.cash.toFixed(2),
      });
    }
    if (resolvedPayments.bank > 0) {
      payments.push({
        paymentMethodCode: "bank_transfer",
        amount: resolvedPayments.bank.toFixed(2),
        referenceNumber: bankRef.trim(),
      });
    }

    setSubmitting(true);
    try {
      const result = await createSalesInvoice({
        customerId: selectedCustomer ? selectedCustomer.id : null,
        warehouseId: defaultWarehouseId,
        dailyClosingId: openShift.id,
        discountAmount: discountNum.toFixed(2),
        taxAmount: "0.00",
        notes: notes.trim() || null,
        items: cart.map((item) => ({
          productId: item.product.id,
          quantity: item.quantity.toFixed(3),
          unitPrice: item.unitPrice.toFixed(2),
          discount: "0.00",
        })),
        payments,
      });

      setLastInvoice(result);
      setCart([]);
      setCashAmount("");
      setBankAmount("");
      setBankRef("");
      setDiscountAmount("0");
      setNotes("");
      await onRefreshData();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Daily Status Bar — بدون نظام ورديات، إغلاق يومية مباشر */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-5 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <span className="inline-flex h-3 w-3 rounded-full bg-emerald-500" />
          <span className="text-sm font-bold text-slate-900 dark:text-white">
            نقطة بيع الزيوت والفلاتر — اليومية النشطة
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            if (onNavigateToDailyClosing) {
              onNavigateToDailyClosing();
            } else {
              setIsClosingModalOpen(true);
            }
          }}
          className="flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-2.5 text-sm font-bold text-white shadow transition hover:bg-amber-700"
        >
          <Lock className="h-4 w-4" />
          <span>إغلاق اليومية</span>
        </button>
      </div>

      {/* Notifications */}
      {lastClosedSummary && (
        <div className="flex items-center justify-between rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
          <span>
            تم إغلاق الوردية #{lastClosedSummary.dailyClosingId} بنجاح. الكاش المتوقع:{" "}
            <strong>{lastClosedSummary.expectedCashInDrawer}</strong> | الفعلي:{" "}
            <strong>{lastClosedSummary.actualCashCounted}</strong> | الفارق:{" "}
            <strong>{lastClosedSummary.cashDifference}</strong>
          </span>
        </div>
      )}

      {lastInvoice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>
            تم اعتماد الفاتورة <strong>{lastInvoice.invoiceNumber}</strong> وتوليد القيد{" "}
            <strong>{lastInvoice.journalEntryNumber}</strong> — الإجمالي:{" "}
            {lastInvoice.totalAmount} ج.م (كاش: {lastInvoice.cashPaid} | تحويل:{" "}
            {lastInvoice.bankTransferPaid} | آجل: {lastInvoice.remainingCredit})
          </span>
        </div>
      )}

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Main POS Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Products Catalog */}
        <div className="space-y-4 lg:col-span-7">
          <div className="relative">
            <Search className="absolute right-4 top-3.5 h-5 w-5 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث باسم الزيت، الفلتر، أو كود SKU..."
              className="w-full rounded-2xl border border-slate-200 bg-white py-3.5 pr-12 pl-4 text-sm text-slate-900 shadow-sm focus:border-amber-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {filteredProducts.map((product) => (
              <button
                key={product.id}
                type="button"
                onClick={() => addToCart(product)}
                className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 text-right shadow-sm transition hover:border-amber-500 hover:shadow-md active:scale-[0.99] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-500"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-mono text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      {product.sku}
                    </span>
                    <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      المتاح: {product.stockQuantity} {product.unit}
                    </span>
                  </div>
                  <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-white">
                    {product.name}
                  </h3>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-slate-800">
                  <span className="text-lg font-extrabold text-amber-600 dark:text-amber-400">
                    {product.sellingPrice} ج.م
                  </span>
                  <span className="rounded-lg bg-amber-50 px-3 py-1 text-xs font-bold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                    + إضافة
                  </span>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Cart & Multi-Payment Panel */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <ShoppingCart className="h-5 w-5 text-amber-600" />
                <span>فاتورة البيع الحالية</span>
              </div>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="flex items-center gap-1 text-xs font-semibold text-rose-600 hover:underline"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>تفريغ</span>
                </button>
              )}
            </div>

            {/* Cart Items */}
            {cart.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-400">
                اختر الأصناف من القائمة لإضافتها للفاتورة
              </div>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto pr-1">
                {cart.map((item) => (
                  <div
                    key={item.product.id}
                    className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/60"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-slate-900 dark:text-white">
                        {item.product.name}
                      </p>
                      <p className="text-xs text-slate-500 dark:text-slate-400">
                        {item.unitPrice.toFixed(2)} × {item.quantity} ={" "}
                        {(item.unitPrice * item.quantity).toFixed(2)} ج.م
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updateQty(item.product.id, -1)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-white text-slate-700 shadow-sm hover:bg-slate-100 dark:bg-slate-700 dark:text-white"
                      >
                        <Minus className="h-4 w-4" />
                      </button>
                      <span className="w-7 text-center text-sm font-bold text-slate-900 dark:text-white">
                        {item.quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.product.id, 1)}
                        className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white shadow-sm hover:bg-amber-700"
                      >
                        <Plus className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Totals & Discount */}
            <div className="space-y-2 border-t border-slate-200 pt-3 text-sm dark:border-slate-800">
              <div className="flex items-center justify-between">
                <span className="text-slate-600 dark:text-slate-400">
                  المجموع الفرعي:
                </span>
                <span className="font-bold text-slate-900 dark:text-white">
                  {subtotal.toFixed(2)} ج.م
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-slate-600 dark:text-slate-400">
                  خصم الفاتورة:
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  className="w-28 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-left font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
              <div className="flex items-center justify-between text-lg font-extrabold text-amber-600 dark:text-amber-400">
                <span>الإجمالي النهائي:</span>
                <span>{totalAmount.toFixed(2)} ج.م</span>
              </div>
            </div>

            {/* Payment Mode Selector (Touch-friendly) */}
            <div className="space-y-3 border-t border-slate-200 pt-3 dark:border-slate-800">
              <label className="block text-xs font-bold text-slate-600 dark:text-slate-400">
                طريقة الدفع (كاش / تحويل / آجل / مختلط)
              </label>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[
                  { id: "cash", label: "كاش", icon: Banknote },
                  { id: "bank_transfer", label: "تحويل", icon: Landmark },
                  { id: "credit", label: "آجل", icon: CreditCard },
                  { id: "split", label: "مختلط", icon: ShoppingCart },
                ].map((m) => {
                  const Icon = m.icon;
                  const active = paymentMode === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentMode(m.id as PaymentMode)}
                      className={`flex items-center justify-center gap-1.5 rounded-xl border py-3 text-xs font-bold transition ${
                        active
                          ? "border-amber-600 bg-amber-600 text-white shadow"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Split Payment Inputs */}
              {paymentMode === "split" && (
                <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                      مبلغ الكاش
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={cashAmount}
                      onChange={(e) => setCashAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-600 dark:text-slate-300">
                      مبلغ التحويل
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={bankAmount}
                      onChange={(e) => setBankAmount(e.target.value)}
                      placeholder="0.00"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                    />
                  </div>
                  <div className="col-span-2 flex justify-between pt-1 text-xs font-bold">
                    <span className="text-slate-600 dark:text-slate-400">
                      المتبقي آجل على العميل:
                    </span>
                    <span className="text-amber-600 dark:text-amber-400">
                      {resolvedPayments.credit.toFixed(2)} ج.م
                    </span>
                  </div>
                </div>
              )}

              {/* Bank Reference Number */}
              {resolvedPayments.bank > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-sky-700 dark:text-sky-300">
                    رقم مرجع التحويل البنكي *
                  </label>
                  <input
                    type="text"
                    value={bankRef}
                    onChange={(e) => setBankRef(e.target.value)}
                    placeholder="مثال: INSTA-884422"
                    className="w-full rounded-xl border border-sky-300 bg-white px-3 py-2.5 text-sm font-semibold dark:border-sky-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              )}

              {/* Customer Selection (Mandatory when credit > 0) */}
              <div>
                <label className="mb-1 flex items-center gap-1 text-xs font-bold text-slate-700 dark:text-slate-300">
                  <UserCheck className="h-4 w-4" />
                  <span>
                    العميل{" "}
                    {resolvedPayments.credit > 0
                      ? "(إجباري للبيع الآجل) *"
                      : "(اختياري للكاش)"}
                  </span>
                </label>
                <select
                  value={selectedCustomerId}
                  onChange={(e) =>
                    setSelectedCustomerId(
                      e.target.value ? Number(e.target.value) : ""
                    )
                  }
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                >
                  <option value="">-- عميل نقدي عام --</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} (دين: {c.currentDebt} / حد: {c.creditLimit})
                    </option>
                  ))}
                </select>

                {selectedCustomer && (
                  <div
                    className={`mt-2 rounded-xl border p-2.5 text-xs ${
                      isCreditOverLimit
                        ? "border-rose-300 bg-rose-50 text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200"
                        : "border-slate-200 bg-slate-50 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                    }`}
                  >
                    <div className="flex justify-between">
                      <span>الرصيد/الدين الحالي:</span>
                      <strong>{selectedCustomer.currentDebt} ج.م</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>حد الائتمان المتاح:</span>
                      <strong>{selectedCustomer.availableCredit} ج.م</strong>
                    </div>
                  </div>
                )}
              </div>

              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="ملاحظات الفاتورة (اختياري)"
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              />
            </div>
          </div>

          <div className="mt-5 flex gap-2">
            <button
              type="button"
              disabled={submitting || cart.length === 0 || isCreditOverLimit}
              onClick={handleCheckout}
              className="flex-1 rounded-2xl bg-emerald-600 py-4 text-base font-extrabold text-white shadow-lg transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting
                ? "جاري تسجيل الفاتورة والقيد..."
                : `اعتماد الفاتورة (${totalAmount.toFixed(2)} ج.م)`}
            </button>

            <button
              type="button"
              onClick={handlePrintCurrentInvoice}
              disabled={cart.length === 0 && !lastInvoice}
              className="flex items-center justify-center gap-2 rounded-2xl border border-slate-300 bg-white px-4 py-4 text-sm font-bold text-slate-800 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <Printer className="h-5 w-5" />
              <span>طباعة فاتورة بيع</span>
            </button>
          </div>
        </div>
      </div>

      {/* قالب طباعة فاتورة البيع الحرارية */}
      {printReceiptData && <InvoiceReceiptPrint data={printReceiptData} />}

      {/* Shift Closing Modal triggered from POS */}
      {openShift && (
        <ShiftClosingModal
          shiftId={openShift.id}
          isOpen={isClosingModalOpen}
          onClose={() => setIsClosingModalOpen(false)}
          onShiftClosed={async (summary) => {
            setIsClosingModalOpen(false);
            setLastClosedSummary(summary);
            await onRefreshData();
          }}
        />
      )}
    </div>
  );
};
