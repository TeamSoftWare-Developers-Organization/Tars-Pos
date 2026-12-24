import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  Banknote,
  Barcode,
  Box,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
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
  PosCategoryDto,
  PosProductDto,
  SalePaymentInput,
} from "../tauri-types";
import { createSalesInvoice, openDailyShift } from "../services/tauriApi";
import { ShiftClosingModal } from "./ShiftClosingModal";

interface CartItem {
  product: PosProductDto;
  quantity: number;
  unitPrice: number;
  saleUnit: "piece" | "box";
}

interface PosScreenProps {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  categories?: PosCategoryDto[];
  customers: CustomerDebtDto[];
  defaultWarehouseId: number;
  nextInvoiceNumber?: string;
  onRefreshData: () => Promise<void>;
  onNavigateToDailyClosing?: () => void;
}

type PaymentMode = "cash" | "bank_transfer" | "credit" | "split";

function formatUnitLabel(unit?: string | null): string {
  const normalized = (unit || "").trim().toLowerCase();
  if (!normalized || normalized === "piece" || normalized === "pcs") {
    return "قطعة";
  }
  if (normalized === "box" || normalized === "carton") {
    return "صندوق";
  }
  return unit!.trim();
}

export const PosScreen: React.FC<PosScreenProps> = ({
  openShift,
  products,
  categories = [],
  customers,
  defaultWarehouseId,
  nextInvoiceNumber = "INV-0001",
  onRefreshData,
  onNavigateToDailyClosing,
}) => {
  const [search, setSearch] = useState("");
  const [selectedCategoryId, setSelectedCategoryId] = useState<number | "all">("all");
  const [stockFilter, setStockFilter] = useState<
    "all" | "low" | "out" | "boxed"
  >("all");
  const [page, setPage] = useState(1);
  const pageSize = 6;
  const [barcodeInput, setBarcodeInput] = useState("");
  const [barcodeNotice, setBarcodeNotice] = useState<string | null>(null);
  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | "">("");
  const [paymentMode, setPaymentMode] = useState<PaymentMode>("cash");
  const [cashAmount, setCashAmount] = useState<string>("");
  const [bankAmount, setBankAmount] = useState<string>("");
  const [bankRef, setBankRef] = useState<string>("");
  const [discountAmount, setDiscountAmount] = useState<string>("0");
  const [dueDate, setDueDate] = useState<string>("");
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
    // إذا كانت السلة فارغة بعد اعتماد الفاتورة مباشرة، اطبع آخر فاتورة تم حفظها مع أصنافها
    if (cart.length === 0 && printReceiptData) {
      setTimeout(() => window.print(), 100);
      return;
    }
    const receiptItems = cart.map((item) => ({
      productName: item.product.name,
      quantity: String(item.quantity),
      unitPrice: item.unitPrice.toFixed(3),
      lineTotal: (item.quantity * item.unitPrice).toFixed(3),
    }));
    setPrintReceiptData({
      invoiceNumber:
        lastInvoice?.invoiceNumber ?? `INV-${Date.now().toString().slice(-6)}`,
      dateTime: new Date().toLocaleString("ar-EG"),
      customerName: selectedCustomer?.name ?? "عميل نقدي عام",
      items: receiptItems,
      subtotal: subtotal.toFixed(3),
      discountAmount: discountNum.toFixed(3),
      taxAmount: "0.00",
      totalAmount: totalAmount.toFixed(3),
      cashPaid: resolvedPayments.cash.toFixed(3),
      bankTransferPaid: resolvedPayments.bank.toFixed(3),
      bankTransferRef: bankRef || null,
      cardPaid: "0.00",
      cardRef: null,
      remainingCredit: resolvedPayments.credit.toFixed(3),
    });
    setTimeout(() => window.print(), 100);
  };

  const lowStockCount = useMemo(
    () =>
      products.filter(
        (p) =>
          p.productType !== "service" &&
          Number(p.stockQuantity) <= Number(p.minStockAlert)
      ).length,
    [products]
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q));
      if (!matchesSearch) return false;

      if (
        selectedCategoryId !== "all" &&
        Number(p.categoryId || 0) !== selectedCategoryId
      ) {
        return false;
      }

      const qty = Number(p.stockQuantity);
      const min = Number(p.minStockAlert);
      if (stockFilter === "low") {
        return p.productType !== "service" && qty > 0 && qty <= min;
      }
      if (stockFilter === "out") {
        return p.productType !== "service" && qty <= 0;
      }
      if (stockFilter === "boxed") {
        return Number(p.unitsPerBox) > 1;
      }
      return true;
    });
  }, [products, search, stockFilter, selectedCategoryId]);

  const totalPages = Math.max(1, Math.ceil(filteredProducts.length / pageSize));
  const paginatedProducts = useMemo(() => {
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * pageSize;
    return filteredProducts.slice(start, start + pageSize);
  }, [filteredProducts, page, totalPages]);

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

  const addToCart = useCallback((product: PosProductDto) => {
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
          saleUnit: "piece",
        },
      ];
    });
  }, []);

  const handleBarcodeScan = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;
      const found = products.find(
        (p) =>
          (p.barcode && p.barcode.trim() === code) ||
          p.sku.trim().toLowerCase() === code.toLowerCase()
      );
      if (found) {
        addToCart(found);
        setBarcodeNotice(`تمت إضافة: ${found.name}`);
      } else {
        setBarcodeNotice(`لم يتم العثور على صنف بالباركود: ${code}`);
      }
      setBarcodeInput("");
    },
    [products, addToCart]
  );

  // مستمع باركود دائم الاستماع على مستوى النافذة
  useEffect(() => {
    let buffer = "";
    let lastKeyTime = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      const isBarcodeField = active === barcodeInputRef.current;
      const isOtherInput =
        active &&
        !isBarcodeField &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          active.tagName === "SELECT" ||
          active.isContentEditable);

      if (isOtherInput || isClosingModalOpen) return;

      const now = Date.now();
      if (now - lastKeyTime > 120) {
        buffer = "";
      }
      lastKeyTime = now;

      if (e.key === "Enter") {
        if (!isBarcodeField && buffer.length >= 3) {
          e.preventDefault();
          handleBarcodeScan(buffer);
          buffer = "";
        }
        return;
      }

      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        buffer += e.key;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleBarcodeScan, isClosingModalOpen]);

  const toggleSaleUnit = (productId: number) => {
    setCart((prev) =>
      prev.map((item) => {
        if (item.product.id !== productId) return item;
        const nextUnit: "piece" | "box" =
          item.saleUnit === "piece" ? "box" : "piece";
        const unitsPerBox = Number(item.product.unitsPerBox || 1);
        const nextPrice =
          nextUnit === "box"
            ? item.product.boxSellingPrice
              ? Number(item.product.boxSellingPrice)
              : Number(item.product.sellingPrice) * unitsPerBox
            : Number(item.product.sellingPrice);
        return {
          ...item,
          saleUnit: nextUnit,
          unitPrice: nextPrice,
        };
      })
    );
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
        `المبلغ الآجل (${resolvedPayments.credit.toFixed(3)}) يتجاوز حد الائتمان المتاح للعميل (${availableCreditNum.toFixed(3)}).`
      );
      return;
    }

    const payments: SalePaymentInput[] = [];
    if (resolvedPayments.cash > 0) {
      payments.push({
        paymentMethodCode: "cash",
        amount: resolvedPayments.cash.toFixed(3),
      });
    }
    if (resolvedPayments.bank > 0) {
      payments.push({
        paymentMethodCode: "bank_transfer",
        amount: resolvedPayments.bank.toFixed(3),
        referenceNumber: bankRef.trim(),
      });
    }

    setSubmitting(true);
    try {
      const result = await createSalesInvoice({
        customerId: selectedCustomer ? selectedCustomer.id : null,
        warehouseId: defaultWarehouseId,
        dailyClosingId: openShift && openShift.status === "open" ? openShift.id : null,
        discountAmount: discountNum.toFixed(3),
        taxAmount: "0.00",
        dueDate: resolvedPayments.credit > 0 && dueDate ? dueDate : null,
        notes: notes.trim() || null,
        items: cart.map((item) => ({
          productId: item.product.id,
          quantity: item.quantity.toFixed(3),
          unitPrice: item.unitPrice.toFixed(3),
          discount: "0.00",
          saleUnit: item.saleUnit,
        })),
        payments,
      });

      setLastInvoice(result);
      setPrintReceiptData({
        invoiceNumber: result.invoiceNumber,
        dateTime: new Date().toLocaleString("ar-EG"),
        customerName: selectedCustomer?.name ?? "عميل نقدي عام",
        items: cart.map((item) => ({
          productName: item.product.name,
          quantity: String(item.quantity),
          unitPrice: item.unitPrice.toFixed(3),
          lineTotal: (item.quantity * item.unitPrice).toFixed(3),
        })),
        subtotal: subtotal.toFixed(3),
        discountAmount: discountNum.toFixed(3),
        taxAmount: "0.00",
        totalAmount: result.totalAmount,
        cashPaid: resolvedPayments.cash.toFixed(3),
        bankTransferPaid: resolvedPayments.bank.toFixed(3),
        bankTransferRef: bankRef.trim() || null,
        cardPaid: "0.00",
        cardRef: null,
        remainingCredit: result.remainingCredit,
      });
      setCart([]);
      setCashAmount("");
      setBankAmount("");
      setBankRef("");
      setDiscountAmount("0");
      setDueDate("");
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
            {lastInvoice.totalAmount} د.ل (كاش: {lastInvoice.cashPaid} | تحويل:{" "}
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
          {/* Always-Active Barcode Listener Bar */}
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 p-3 dark:border-amber-900/60 dark:bg-amber-950/20">
            <Barcode className="h-5 w-5 text-amber-600" />
            <input
              ref={barcodeInputRef}
              type="text"
              value={barcodeInput}
              onChange={(e) => setBarcodeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleBarcodeScan(barcodeInput);
                }
              }}
              placeholder="قارئ الباركود دائم الاستماع (امسح الباركود أو اكتبه واضغط Enter)..."
              className="flex-1 rounded-xl border border-amber-300 bg-white px-3 py-2 text-sm font-bold text-slate-900 focus:border-amber-500 focus:outline-none dark:border-amber-800 dark:bg-slate-900 dark:text-white"
            />
            {barcodeNotice && (
              <span className="rounded-lg bg-white px-2.5 py-1 text-xs font-bold text-amber-700 shadow-sm dark:bg-slate-800 dark:text-amber-300">
                {barcodeNotice}
              </span>
            )}
          </div>

          {/* Search & Low-Stock Filters */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1">
              <Search className="absolute right-4 top-3.5 h-5 w-5 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="ابحث باسم القطعة، الزيت، الباركود، أو SKU..."
                className="w-full rounded-2xl border border-slate-200 bg-white py-3 pr-12 pl-4 text-sm text-slate-900 shadow-sm focus:border-amber-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white"
              />
            </div>

            {lowStockCount > 0 && (
              <span className="flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                <AlertTriangle className="h-4 w-4" />
                <span>{lowStockCount} أصناف منخفضة/نافذة</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              { id: "all", label: "الكل" },
              { id: "low", label: "قارب على النفاذ" },
              { id: "out", label: "نفذت الكمية" },
              { id: "boxed", label: "يدعم البيع بالصندوق" },
            ].map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setStockFilter(f.id as "all" | "low" | "out" | "boxed");
                  setPage(1);
                }}
                className={`rounded-xl px-3.5 py-2 text-xs font-bold transition ${
                  stockFilter === f.id
                    ? "bg-amber-600 text-white shadow"
                    : "bg-white text-slate-700 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300"
                }`}
              >
                {f.label}
              </button>
            ))}
            {categories.length > 0 && (
              <select
                value={selectedCategoryId}
                onChange={(e) => {
                  setSelectedCategoryId(
                    e.target.value === "all" ? "all" : Number(e.target.value)
                  );
                  setPage(1);
                }}
                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200"
              >
                <option value="all">كل التصنيفات</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="grid auto-rows-fr grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {paginatedProducts.map((product) => {
              const qtyNum = Math.max(0, Number(product.stockQuantity) || 0);
              const minNum = Number(product.minStockAlert) || 0;
              const rawBox = Number(product.unitsPerBox);
              const unitsPerBox = Number.isFinite(rawBox) && rawBox > 0 ? rawBox : 0;
              const hasBoxes = unitsPerBox > 1;
              const fullBoxes = hasBoxes ? Math.floor(qtyNum / unitsPerBox) : 0;
              const remPieces = hasBoxes
                ? Math.round((qtyNum - fullBoxes * unitsPerBox) * 1000) / 1000
                : qtyNum;
              const fmtQty = (n: number) =>
                Number.isFinite(n)
                  ? Number.isInteger(n)
                    ? String(n)
                    : n.toFixed(3).replace(/\.?0+$/, "")
                  : "0";
              const unitLabel = formatUnitLabel(product.unit);
              const isOut = product.productType !== "service" && qtyNum <= 0;
              const isLow =
                product.productType !== "service" && qtyNum > 0 && qtyNum <= minNum;
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addToCart(product)}
                  className="flex h-full min-h-[168px] w-full flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white p-3 text-right shadow-sm transition hover:border-amber-500 hover:shadow-md active:scale-[0.99] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-amber-500"
                >
                  <div className="w-full space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                          {product.sku}
                          {product.barcode ? ` • ${product.barcode}` : ""}
                        </span>
                        {product.categoryName && (
                          <span className="rounded bg-sky-50 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950/60 dark:text-sky-300">
                            {product.categoryName}
                          </span>
                        )}
                      </div>
                      {isOut ? (
                        <span className="rounded bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
                          نفذت الكمية
                        </span>
                      ) : isLow ? (
                        <span className="rounded bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
                          مخزون منخفض
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300">
                          متوفر
                        </span>
                      )}
                    </div>

                    <h3 className="line-clamp-2 overflow-hidden text-sm font-extrabold leading-snug text-slate-900 dark:text-white">
                      {product.name}
                    </h3>

                    {product.productType !== "service" && (
                      <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-slate-50 p-2 text-[11px] dark:bg-slate-800/60">
                        <div className="flex flex-col">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            عدد القطع
                          </span>
                          <span className="font-mono font-extrabold text-slate-800 dark:text-slate-100">
                            {fmtQty(qtyNum)} {unitLabel}
                          </span>
                        </div>
                        <div className="flex flex-col border-r border-slate-200 pr-2 dark:border-slate-700">
                          <span className="text-[10px] text-slate-500 dark:text-slate-400">
                            عدد الصناديق
                          </span>
                          <span className="font-mono font-extrabold text-sky-700 dark:text-sky-300">
                            {hasBoxes ? (
                              <>
                                {fullBoxes} صندوق
                                {remPieces > 0 ? ` (+${fmtQty(remPieces)})` : ""}
                              </>
                            ) : (
                              "قطاعي فقط"
                            )}
                          </span>
                        </div>
                        {hasBoxes && (
                          <div className="col-span-2 flex flex-wrap items-center justify-between gap-1 border-t border-slate-200 pt-1 text-[10px] font-semibold text-slate-600 dark:border-slate-700 dark:text-slate-300">
                            <span>
                              سعة الصندوق: {fmtQty(unitsPerBox)} {unitLabel}
                            </span>
                            {product.boxSellingPrice && (
                              <span className="font-bold text-sky-700 dark:text-sky-300">
                                سعر الصندوق: {product.boxSellingPrice} د.ل
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="mt-2.5 flex w-full shrink-0 items-center justify-between border-t border-slate-100 pt-2 dark:border-slate-800">
                    <span className="text-sm font-extrabold text-amber-600 dark:text-amber-400">
                      {product.sellingPrice} د.ل
                    </span>
                    <span className="rounded-lg bg-amber-50 px-2.5 py-1 text-xs font-bold text-amber-700 dark:bg-amber-950/50 dark:text-amber-300">
                      + إضافة
                    </span>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold dark:border-slate-800 dark:bg-slate-900">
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
                صفحة {page} من {totalPages} ({filteredProducts.length} صنف)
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
          )}
        </div>

        {/* Cart & Multi-Payment Panel */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 dark:border-slate-800">
              <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white">
                <ShoppingCart className="h-5 w-5 text-amber-600" />
                <span>فاتورة البيع الحالية</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={lastInvoice?.invoiceNumber ?? nextInvoiceNumber}
                  aria-label="رقم الفاتورة التلقائي"
                  className="w-28 rounded-lg border border-slate-200 bg-slate-100 px-2.5 py-1 text-center font-mono text-xs font-extrabold text-slate-700 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                />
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
                        {item.unitPrice.toFixed(3)} د.ل × {item.quantity} (
                        {item.saleUnit === "box"
                          ? `صندوق × ${item.product.unitsPerBox} قطعة`
                          : formatUnitLabel(item.product.unit)}
                        ) = {(item.unitPrice * item.quantity).toFixed(3)} د.ل
                      </p>
                      {item.saleUnit === "box" && Number(item.product.unitsPerBox) > 1 && (
                        <p className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
                          يُخصم من المخزون: {item.quantity * Number(item.product.unitsPerBox)} قطعة
                        </p>
                      )}
                      {Number(item.product.unitsPerBox) > 1 && (
                        <div className="mt-1.5 inline-flex items-center overflow-hidden rounded-lg border border-sky-200 bg-white dark:border-sky-800 dark:bg-slate-900">
                          <button
                            type="button"
                            onClick={() => {
                              if (item.saleUnit !== "piece") toggleSaleUnit(item.product.id);
                            }}
                            className={`px-2.5 py-1 text-[11px] font-bold transition ${
                              item.saleUnit === "piece"
                                ? "bg-amber-600 text-white"
                                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            قطعة
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (item.saleUnit !== "box") toggleSaleUnit(item.product.id);
                            }}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold transition ${
                              item.saleUnit === "box"
                                ? "bg-sky-600 text-white"
                                : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                            }`}
                          >
                            <Box className="h-3 w-3" />
                            <span>صندوق ({item.product.unitsPerBox})</span>
                          </button>
                        </div>
                      )}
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
                  {subtotal.toFixed(3)} د.ل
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
                <span>{totalAmount.toFixed(3)} د.ل</span>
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
                      {resolvedPayments.credit.toFixed(3)} د.ل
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
                      <strong>{selectedCustomer.currentDebt} د.ل</strong>
                    </div>
                    <div className="flex justify-between">
                      <span>حد الائتمان المتاح:</span>
                      <strong>{selectedCustomer.availableCredit} د.ل</strong>
                    </div>
                  </div>
                )}
              </div>

              {resolvedPayments.credit > 0 && (
                <div>
                  <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-400">
                    تاريخ استحقاق الآجل (اختياري)
                  </label>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
                  />
                </div>
              )}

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
                : `اعتماد الفاتورة (${totalAmount.toFixed(3)} د.ل)`}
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
