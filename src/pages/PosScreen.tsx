import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Banknote,
  Building2,
  CheckCircle2,
  CreditCard,
  Plus,
  Printer,
  ShieldCheck,
  ShoppingCart,
  Trash2,
  UserCheck,
} from "lucide-react";
import {
  InvoiceReceiptPrint,
  type InvoiceReceiptPrintData,
} from "../components/print/InvoiceReceiptPrint";
import type {
  InvoiceAuditRequest,
  InvoicePaymentInput,
  RustVerifyInvoiceResult,
} from "../tauri-types";
import type { CreateSalesInvoiceInput } from "../services/sales.service";

export interface PosProductOption {
  id: number;
  sku: string;
  name: string;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  availableStock?: string;
}

export interface PosCustomerOption {
  id: number;
  name: string;
  phone?: string | null;
  currentDebt: string;
  creditLimit: string;
}

interface CartLine {
  productId: number;
  productName: string;
  quantity: string;
  unitCost: string;
  unitPrice: string;
  discount: string;
}

export interface PosScreenProps {
  products: PosProductOption[];
  customers: PosCustomerOption[];
  warehouseId?: number;
  /** دالة تثبيت الفاتورة عبر Drizzle (createSalesInvoice) بعد نجاح تدقيق Rust */
  onSaveVerifiedInvoice?: (
    input: CreateSalesInvoiceInput,
    verified: RustVerifyInvoiceResult
  ) => Promise<void>;
}

async function invokeTauri<T>(
  cmd: string,
  args?: Record<string, unknown>
): Promise<T> {
  const internals = (window as unknown as {
    __TAURI_INTERNALS__?: {
      invoke: <R>(c: string, a?: Record<string, unknown>) => Promise<R>;
    };
  }).__TAURI_INTERNALS__;

  if (!internals?.invoke) {
    throw new Error(
      "أمر التدقيق verify_invoice يتطلب تشغيل التطبيق داخل بيئة Tauri."
    );
  }
  return internals.invoke<T>(cmd, args);
}

export function PosScreen({
  products,
  customers,
  warehouseId = 1,
  onSaveVerifiedInvoice,
}: PosScreenProps) {
  const [selectedProductId, setSelectedProductId] = useState<number>(
    products[0]?.id ?? 0
  );
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<number | "">("");
  const [discountAmount, setDiscountAmount] = useState("0.00");
  const [taxAmount, setTaxAmount] = useState("0.00");

  // فصل قنوات الدفع: كاش، تحويل بنكي (مع رقم مرجع)، بطاقة
  const [cashAmount, setCashAmount] = useState("0.00");
  const [bankTransferAmount, setBankTransferAmount] = useState("0.00");
  const [bankTransferRef, setBankTransferRef] = useState("");
  const [cardAmount, setCardAmount] = useState("0.00");
  const [cardRef, setCardRef] = useState("");
  const [notes, setNotes] = useState("");

  const [auditReport, setAuditReport] = useState<RustVerifyInvoiceResult | null>(
    null
  );
  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [printData, setPrintData] = useState<InvoiceReceiptPrintData | null>(null);

  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === customerId) ?? null,
    [customers, customerId]
  );

  const subtotal = useMemo(() => {
    return cart.reduce((acc, item) => {
      const q = Number.parseFloat(item.quantity || "0") || 0;
      const p = Number.parseFloat(item.unitPrice || "0") || 0;
      const d = Number.parseFloat(item.discount || "0") || 0;
      return acc + (q * p - d);
    }, 0);
  }, [cart]);

  const netTotal = useMemo(() => {
    const disc = Number.parseFloat(discountAmount || "0") || 0;
    const tax = Number.parseFloat(taxAmount || "0") || 0;
    return Math.max(0, subtotal - disc + tax);
  }, [subtotal, discountAmount, taxAmount]);

  const totalPaid = useMemo(() => {
    const c = Number.parseFloat(cashAmount || "0") || 0;
    const b = Number.parseFloat(bankTransferAmount || "0") || 0;
    const k = Number.parseFloat(cardAmount || "0") || 0;
    return c + b + k;
  }, [cashAmount, bankTransferAmount, cardAmount]);

  const remainingCredit = Math.max(0, netTotal - totalPaid);

  const addProductToCart = () => {
    const product = products.find((p) => p.id === selectedProductId);
    if (!product) return;

    setCart((prev) => {
      const existing = prev.find((l) => l.productId === product.id);
      if (existing) {
        return prev.map((l) =>
          l.productId === product.id
            ? {
                ...l,
                quantity: (
                  (Number.parseFloat(l.quantity) || 0) + 1
                ).toFixed(3),
              }
            : l
        );
      }
      return [
        ...prev,
        {
          productId: product.id,
          productName: product.name,
          quantity: "1.000",
          unitCost: product.costPrice,
          unitPrice: product.sellingPrice,
          discount: "0.00",
        },
      ];
    });
    setAuditReport(null);
  };

  const buildPaymentsList = (): InvoicePaymentInput[] => {
    const list: InvoicePaymentInput[] = [];
    if ((Number.parseFloat(cashAmount) || 0) > 0) {
      list.push({
        paymentMethodCode: "cash",
        amount: (Number.parseFloat(cashAmount) || 0).toFixed(2),
        referenceNumber: null,
      });
    }
    if ((Number.parseFloat(bankTransferAmount) || 0) > 0) {
      list.push({
        paymentMethodCode: "bank_transfer",
        amount: (Number.parseFloat(bankTransferAmount) || 0).toFixed(2),
        referenceNumber: bankTransferRef.trim() || null,
      });
    }
    if ((Number.parseFloat(cardAmount) || 0) > 0) {
      list.push({
        paymentMethodCode: "card",
        amount: (Number.parseFloat(cardAmount) || 0).toFixed(2),
        referenceNumber: cardRef.trim() || null,
      });
    }
    return list;
  };

  /**
   * الخطوة 1: التدقيق المسبق في Rust (verify_invoice) وفحص نسبة 30%
   */
  const handleVerifyWithRust = async (): Promise<RustVerifyInvoiceResult | null> => {
    setErrorMsg(null);
    setSuccessMsg(null);
    if (cart.length === 0) {
      setErrorMsg("أضف صنفاً واحداً على الأقل قبل التدقيق.");
      return null;
    }
    if (remainingCredit > 0.005 && !selectedCustomer) {
      setErrorMsg("يجب تحديد العميل عند وجود مبلغ آجل متبقٍ على الفاتورة.");
      return null;
    }

    setVerifying(true);
    try {
      const request: InvoiceAuditRequest = {
        items: cart.map((l) => ({
          productId: l.productId,
          productName: l.productName,
          quantity: l.quantity,
          unitCost: l.unitCost,
          unitPrice: l.unitPrice,
          discount: l.discount,
        })),
        discountAmount: (Number.parseFloat(discountAmount) || 0).toFixed(2),
        taxAmount: (Number.parseFloat(taxAmount) || 0).toFixed(2),
        reportedTotalAmount: netTotal.toFixed(2),
        payments: buildPaymentsList(),
        customerCurrentDebt: selectedCustomer?.currentDebt,
        customerCreditLimit: selectedCustomer?.creditLimit,
      };

      const verified = await invokeTauri<RustVerifyInvoiceResult>(
        "verify_invoice",
        { request }
      );
      setAuditReport(verified);
      return verified;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
      return null;
    } finally {
      setVerifying(false);
    }
  };

  /**
   * الخطوة 2: الاعتماد والحفظ الذري عبر Drizzle (createSalesInvoice) فقط عند نجاح تدقيق Rust
   */
  const handleCompleteSale = async () => {
    const verified = auditReport ?? (await handleVerifyWithRust());
    if (!verified || !verified.isValid) {
      return;
    }

    setSaving(true);
    setErrorMsg(null);
    try {
      const salesInput: CreateSalesInvoiceInput = {
        customerId: selectedCustomer?.id ?? null,
        warehouseId,
        discountAmount: (Number.parseFloat(discountAmount) || 0).toFixed(2),
        taxAmount: (Number.parseFloat(taxAmount) || 0).toFixed(2),
        notes: notes.trim() || null,
        items: cart.map((l) => ({
          productId: l.productId,
          productName: l.productName,
          quantity: l.quantity,
          unitCost: l.unitCost,
          unitPrice: l.unitPrice,
          discount: l.discount,
        })),
        payments: buildPaymentsList(),
      };

      if (onSaveVerifiedInvoice) {
        await onSaveVerifiedInvoice(salesInput, verified);
      }

      setSuccessMsg(
        `تم اعتماد وحفظ الفاتورة بنجاح (الإجمالي: ${verified.calculatedTotal} | كاش: ${verified.cashPaid} | تحويل: ${verified.bankTransferPaid} | آجل: ${verified.remainingCredit})`
      );
      setPrintData({
        invoiceNumber: `INV-${Date.now()}`,
        dateTime: new Date().toLocaleString("ar-EG"),
        customerName: selectedCustomer?.name ?? null,
        items: cart.map((l) => {
          const q = Number.parseFloat(l.quantity || "0") || 0;
          const p = Number.parseFloat(l.unitPrice || "0") || 0;
          const d = Number.parseFloat(l.discount || "0") || 0;
          return {
            productName: l.productName,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            lineTotal: (q * p - d).toFixed(2),
          };
        }),
        subtotal: verified.calculatedSubtotal,
        discountAmount: (Number.parseFloat(discountAmount) || 0).toFixed(2),
        taxAmount: (Number.parseFloat(taxAmount) || 0).toFixed(2),
        totalAmount: verified.calculatedTotal,
        cashPaid: verified.cashPaid,
        bankTransferPaid: verified.bankTransferPaid,
        bankTransferRef: bankTransferRef.trim() || null,
        cardPaid: verified.cardPaid,
        cardRef: cardRef.trim() || null,
        remainingCredit: verified.remainingCredit,
      });
      setTimeout(() => window.print(), 120);
      setCart([]);
      setCashAmount("0.00");
      setBankTransferAmount("0.00");
      setBankTransferRef("");
      setCardAmount("0.00");
      setCardRef("");
      setDiscountAmount("0.00");
      setTaxAmount("0.00");
      setNotes("");
      setAuditReport(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* شريط إضافة الأصناف وتحديد العميل */}
      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="md:col-span-2">
          <label className="text-xs font-bold text-slate-500">
            إضافة قطعة غيار أو زيت إلى الفاتورة
          </label>
          <div className="mt-1.5 flex gap-2">
            <select
              value={selectedProductId}
              onChange={(e) => setSelectedProductId(Number(e.target.value))}
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku}) — {p.sellingPrice}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addProductToCart}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة</span>
            </button>
          </div>
        </div>

        <div>
          <label className="flex items-center gap-1 text-xs font-bold text-slate-500">
            <UserCheck className="h-3.5 w-3.5" />
            <span>العميل (إلزامي للبيع الآجل)</span>
          </label>
          <select
            value={customerId}
            onChange={(e) =>
              setCustomerId(e.target.value ? Number(e.target.value) : "")
            }
            className="mt-1.5 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">عميل نقدي عام</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} (دين: {c.currentDebt} / سقف: {c.creditLimit})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* جدول السلة */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
          <ShoppingCart className="h-5 w-5 text-amber-600" />
          <span>أصناف الفاتورة ({cart.length})</span>
        </div>

        {cart.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-400">
            السلة فارغة — أضف قطع غيار أو زيوت للبدء.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                  <th className="py-2">الصنف</th>
                  <th className="py-2">الكمية</th>
                  <th className="py-2">سعر البيع</th>
                  <th className="py-2">خصم السطر</th>
                  <th className="py-2">حذف</th>
                </tr>
              </thead>
              <tbody>
                {cart.map((line) => (
                  <tr
                    key={line.productId}
                    className="border-b border-slate-100 dark:border-slate-800/60"
                  >
                    <td className="py-2 font-semibold">{line.productName}</td>
                    <td className="py-2">
                      <input
                        type="number"
                        step="0.1"
                        value={line.quantity}
                        onChange={(e) => {
                          setCart((prev) =>
                            prev.map((l) =>
                              l.productId === line.productId
                                ? { ...l, quantity: e.target.value }
                                : l
                            )
                          );
                          setAuditReport(null);
                        }}
                        className="w-24 rounded-lg border border-slate-200 px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </td>
                    <td className="py-2 font-mono">{line.unitPrice}</td>
                    <td className="py-2">
                      <input
                        type="number"
                        step="0.01"
                        value={line.discount}
                        onChange={(e) => {
                          setCart((prev) =>
                            prev.map((l) =>
                              l.productId === line.productId
                                ? { ...l, discount: e.target.value }
                                : l
                            )
                          );
                          setAuditReport(null);
                        }}
                        className="w-24 rounded-lg border border-slate-200 px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                      />
                    </td>
                    <td className="py-2">
                      <button
                        type="button"
                        onClick={() => {
                          setCart((prev) =>
                            prev.filter((l) => l.productId !== line.productId)
                          );
                          setAuditReport(null);
                        }}
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* قنوات الدفع المنفصلة (كاش، تحويل بمرجع، بطاقة) + ملخص الآجل */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold text-emerald-700 dark:text-emerald-400">
            <Banknote className="h-4 w-4" />
            <span>الدفع كاش</span>
          </div>
          <input
            type="number"
            step="0.01"
            value={cashAmount}
            onChange={(e) => {
              setCashAmount(e.target.value);
              setAuditReport(null);
            }}
            className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono font-bold dark:border-slate-700 dark:bg-slate-950"
          />
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold text-blue-700 dark:text-blue-400">
            <Building2 className="h-4 w-4" />
            <span>تحويل بنكي (رقم المرجع إلزامي)</span>
          </div>
          <div className="space-y-2">
            <input
              type="number"
              step="0.01"
              value={bankTransferAmount}
              onChange={(e) => {
                setBankTransferAmount(e.target.value);
                setAuditReport(null);
              }}
              placeholder="مبلغ التحويل"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono font-bold dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              value={bankTransferRef}
              onChange={(e) => {
                setBankTransferRef(e.target.value);
                setAuditReport(null);
              }}
              placeholder="رقم مرجع التحويل / إنستاباي"
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="mb-2 flex items-center gap-2 text-sm font-bold text-purple-700 dark:text-purple-400">
            <CreditCard className="h-4 w-4" />
            <span>بطاقة بنكية + الآجل المتبقي</span>
          </div>
          <div className="space-y-2">
            <input
              type="number"
              step="0.01"
              value={cardAmount}
              onChange={(e) => {
                setCardAmount(e.target.value);
                setAuditReport(null);
              }}
              placeholder="مبلغ البطاقة"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono font-bold dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="text"
              value={cardRef}
              onChange={(e) => {
                setCardRef(e.target.value);
                setAuditReport(null);
              }}
              placeholder="رقم إيصال البطاقة (اختياري)"
              className="w-full rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-between rounded-lg bg-slate-50 px-3 py-1.5 text-xs font-bold dark:bg-slate-800">
              <span>المتبقي آجل:</span>
              <span className="font-mono text-amber-600">
                {remainingCredit.toFixed(2)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* عرض أخطاء وتحذيرات تدقيق Rust (نسبة 30%) */}
      {auditReport && auditReport.errors.length > 0 && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-900 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <p className="font-extrabold">أخطاء مانعة من تدقيق Rust (verify_invoice):</p>
          <ul className="mt-1 list-disc pr-5">
            {auditReport.errors.map((e, idx) => (
              <li key={idx}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {auditReport && auditReport.warnings.length > 0 && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
          <div className="flex items-center gap-1.5 font-extrabold">
            <AlertTriangle className="h-4 w-4" />
            <span>تنبيهات نسبة 30% (غير مانعة للبيع المسموح):</span>
          </div>
          <ul className="mt-1 list-disc pr-5">
            {auditReport.warnings.map((w, idx) => (
              <li key={idx}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {errorMsg}
        </div>
      )}

      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{successMsg}</span>
        </div>
      )}

      {/* أزرار التدقيق والحفظ */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="text-sm">
          <span className="text-slate-500">صافي الإجمالي: </span>
          <span className="font-mono text-xl font-black text-slate-900 dark:text-white">
            {netTotal.toFixed(2)}
          </span>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            disabled={verifying || cart.length === 0}
            onClick={handleVerifyWithRust}
            className="inline-flex items-center gap-2 rounded-xl border border-amber-600 px-5 py-2.5 text-sm font-bold text-amber-700 hover:bg-amber-50 disabled:opacity-50 dark:text-amber-400"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{verifying ? "جاري التدقيق..." : "1. تدقيق الفاتورة (Rust)"}</span>
          </button>

          <button
            type="button"
            disabled={!printData}
            onClick={() => window.print()}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-300 px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:text-slate-200"
          >
            <Printer className="h-4 w-4" />
            <span>طباعة آخر إيصال</span>
          </button>

          <button
            type="button"
            disabled={saving || cart.length === 0 || (auditReport !== null && !auditReport.isValid)}
            onClick={handleCompleteSale}
            className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-extrabold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
          >
            <CheckCircle2 className="h-4 w-4" />
            <span>{saving ? "جاري الحفظ..." : "2. اعتماد وحفظ الفاتورة"}</span>
          </button>
        </div>
      </div>

      {/* قالب طباعة الإيصال الحراري (80mm) يظهر فقط عند الطباعة */}
      <InvoiceReceiptPrint data={printData} />
    </div>
  );
}

export default PosScreen;
