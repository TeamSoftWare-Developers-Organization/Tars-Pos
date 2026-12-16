import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";
import type {
  CustomerDebtDto,
  OpenShiftDto,
  PosProductDto,
  ReturnsBootstrapData,
} from "../tauri-types";
import {
  createPurchaseReturn,
  createSalesReturn,
  getReturnsBootstrapData,
} from "../services/tauriApi";

interface ReturnsScreenProps {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  customers: CustomerDebtDto[];
  defaultWarehouseId: number;
  onRefreshData: () => Promise<void>;
}

interface ReturnDraftLine {
  productId: number;
  quantity: string;
  unitPrice: string;
}

export const ReturnsScreen: React.FC<ReturnsScreenProps> = ({
  openShift,
  products,
  customers,
  defaultWarehouseId,
  onRefreshData,
}) => {
  const [returnMode, setReturnMode] = useState<"sales" | "purchase">("sales");
  const [bootstrap, setBootstrap] = useState<ReturnsBootstrapData>({
    salesInvoices: [],
    purchaseInvoices: [],
    suppliers: [],
    recentReturns: [],
  });
  const [originalInvoiceId, setOriginalInvoiceId] = useState<number | "">("");
  const [partyId, setPartyId] = useState<number | "">("");
  const [method, setMethod] = useState<string>("cash");
  const [referenceNumber, setReferenceNumber] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [lines, setLines] = useState<ReturnDraftLine[]>([]);
  const [selectedProdId, setSelectedProdId] = useState<number | "">("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const loadBootstrap = useCallback(async () => {
    try {
      const data = await getReturnsBootstrapData();
      setBootstrap(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  const handleModeChange = (mode: "sales" | "purchase") => {
    setReturnMode(mode);
    setOriginalInvoiceId("");
    setPartyId("");
    setMethod("cash");
    setReferenceNumber("");
    setLines([]);
    setError(null);
    setSuccessMsg(null);
  };

  const addLine = () => {
    const prod = products.find((p) => p.id === selectedProdId);
    if (!prod) return;
    setLines((prev) => [
      ...prev,
      {
        productId: prod.id,
        quantity: "1.000",
        unitPrice:
          returnMode === "sales" ? prod.sellingPrice : prod.costPrice,
      },
    ]);
    setSelectedProdId("");
  };

  const totalAmount = lines.reduce(
    (sum, l) => sum + Number(l.quantity || 0) * Number(l.unitPrice || 0),
    0
  );

  const handleSubmit = async () => {
    setError(null);
    setSuccessMsg(null);
    if (lines.length === 0) {
      setError("أضف صنفاً واحداً على الأقل لإتمام المرتجع.");
      return;
    }

    setSubmitting(true);
    try {
      if (returnMode === "sales") {
        if (!openShift || openShift.status !== "open") {
          throw new Error("لا توجد وردية مفتوحة! افتح وردية لتسجيل مرتجع مبيعات.");
        }
        const res = await createSalesReturn({
          originalInvoiceId: originalInvoiceId ? Number(originalInvoiceId) : null,
          customerId: partyId ? Number(partyId) : null,
          warehouseId: defaultWarehouseId,
          dailyClosingId: openShift.id,
          refundMethod: method as "cash" | "bank_transfer" | "credit_offset",
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
          items: lines,
        });
        setSuccessMsg(
          `تم اعتماد مرتجع المبيعات ${res.returnNumber} بمبلغ ${res.totalAmount} ج.م وتحديث المخزون والقيد المزدوج.`
        );
      } else {
        const res = await createPurchaseReturn({
          originalPurchaseId: originalInvoiceId ? Number(originalInvoiceId) : null,
          supplierId: partyId ? Number(partyId) : null,
          warehouseId: defaultWarehouseId,
          settlementMethod: method as
            | "cash"
            | "bank_transfer"
            | "supplier_offset",
          referenceNumber: referenceNumber.trim() || null,
          notes: notes.trim() || null,
          items: lines,
        });
        setSuccessMsg(
          `تم اعتماد مرتجع المشتريات ${res.returnNumber} بمبلغ ${res.totalAmount} ج.م وتحديث المخزون والقيد المزدوج.`
        );
      }

      setLines([]);
      setOriginalInvoiceId("");
      setReferenceNumber("");
      setNotes("");
      await Promise.all([loadBootstrap(), onRefreshData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-2">
          <RotateCcw className="h-5 w-5 text-amber-600" />
          <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
            إدارة مرتجعات البيع والشراء
          </h2>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => handleModeChange("sales")}
            className={`rounded-xl px-5 py-2.5 text-sm font-bold transition ${
              returnMode === "sales"
                ? "bg-amber-600 text-white shadow"
                : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            مرتجع مبيعات (دخول للمخزن)
          </button>
          <button
            type="button"
            onClick={() => handleModeChange("purchase")}
            className={`rounded-xl px-5 py-2.5 text-sm font-bold transition ${
              returnMode === "purchase"
                ? "bg-amber-600 text-white shadow"
                : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            مرتجع مشتريات (خروج للمورد)
          </button>
        </div>
      </div>

      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        {/* Return Form */}
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                {returnMode === "sales"
                  ? "ربط بفاتورة مبيعات أصلية (اختياري)"
                  : "ربط بفاتورة مشتريات أصلية (اختياري)"}
              </label>
              <select
                value={originalInvoiceId}
                onChange={(e) => {
                  const id = e.target.value ? Number(e.target.value) : "";
                  setOriginalInvoiceId(id);
                  const list =
                    returnMode === "sales"
                      ? bootstrap.salesInvoices
                      : bootstrap.purchaseInvoices;
                  const found = list.find((inv) => inv.id === id);
                  if (found?.partyId) setPartyId(found.partyId);
                }}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="">-- مرتجع مباشر بدون ربط --</option>
                {(returnMode === "sales"
                  ? bootstrap.salesInvoices
                  : bootstrap.purchaseInvoices
                ).map((inv) => (
                  <option key={inv.id} value={inv.id}>
                    {inv.invoiceNumber} ({inv.totalAmount} ج.م)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                {returnMode === "sales" ? "العميل" : "المورد"}
              </label>
              <select
                value={partyId}
                onChange={(e) =>
                  setPartyId(e.target.value ? Number(e.target.value) : "")
                }
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="">-- اختر --</option>
                {returnMode === "sales"
                  ? customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} (دين: {c.currentDebt})
                      </option>
                    ))
                  : bootstrap.suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} (رصيد: {s.currentBalance})
                      </option>
                    ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-bold text-slate-600 dark:text-slate-300">
                طريقة تسوية المرتجع
              </label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value)}
                className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              >
                <option value="cash">كاش (خزينة الدرج)</option>
                <option value="bank_transfer">تحويل بنكي</option>
                <option
                  value={
                    returnMode === "sales" ? "credit_offset" : "supplier_offset"
                  }
                >
                  {returnMode === "sales"
                    ? "خصم من مديونية العميل"
                    : "خصم من حساب المورد"}
                </option>
              </select>
            </div>

            {method === "bank_transfer" && (
              <div>
                <label className="mb-1 block text-xs font-bold text-sky-700 dark:text-sky-300">
                  رقم مرجع التحويل *
                </label>
                <input
                  type="text"
                  value={referenceNumber}
                  onChange={(e) => setReferenceNumber(e.target.value)}
                  className="w-full rounded-xl border border-sky-300 bg-white px-3 py-2.5 text-sm dark:border-sky-700 dark:bg-slate-800 dark:text-white"
                />
              </div>
            )}
          </div>

          {/* Add Product Line */}
          <div className="flex gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
            <select
              value={selectedProdId}
              onChange={(e) =>
                setSelectedProdId(e.target.value ? Number(e.target.value) : "")
              }
              className="flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">-- اختر صنفاً لإضافته للمرتجع --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={addLine}
              disabled={!selectedProdId}
              className="flex items-center gap-1 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-40"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة</span>
            </button>
          </div>

          {/* Lines Table */}
          {lines.length > 0 && (
            <div className="space-y-2">
              {lines.map((line, idx) => {
                const prod = products.find((p) => p.id === line.productId);
                return (
                  <div
                    key={`${line.productId}-${idx}`}
                    className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60"
                  >
                    <span className="min-w-[140px] flex-1 text-sm font-bold text-slate-900 dark:text-white">
                      {prod?.name}
                    </span>
                    <input
                      type="number"
                      step="0.001"
                      min="0.001"
                      value={line.quantity}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, quantity: e.target.value } : l
                          )
                        )
                      }
                      className="w-24 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      title="الكمية"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0.01"
                      value={line.unitPrice}
                      onChange={(e) =>
                        setLines((prev) =>
                          prev.map((l, i) =>
                            i === idx ? { ...l, unitPrice: e.target.value } : l
                          )
                        )
                      }
                      className="w-28 rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm font-bold dark:border-slate-600 dark:bg-slate-900 dark:text-white"
                      title="السعر"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setLines((prev) => prev.filter((_, i) => i !== idx))
                      }
                      className="rounded-lg p-2 text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="سبب المرتجع أو ملاحظات..."
            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />

          <div className="flex items-center justify-between border-t border-slate-200 pt-3 dark:border-slate-800">
            <span className="text-base font-extrabold text-amber-600 dark:text-amber-400">
              إجمالي المرتجع: {totalAmount.toFixed(2)} ج.م
            </span>
            <button
              type="button"
              disabled={submitting || lines.length === 0}
              onClick={handleSubmit}
              className="rounded-xl bg-emerald-600 px-6 py-3 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? "جاري التنفيذ..." : "اعتماد المرتجع والقيد"}
            </button>
          </div>
        </div>

        {/* Recent Returns Log */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <div className="mb-3 flex items-center gap-2 border-b border-slate-200 pb-3 font-bold text-slate-900 dark:border-slate-800 dark:text-white">
            <ArrowRightLeft className="h-5 w-5 text-amber-600" />
            <span>سجل المرتجعات الأخيرة</span>
          </div>
          {bootstrap.recentReturns.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              لا توجد حركات مرتجعات مسجلة حتى الآن.
            </p>
          ) : (
            <div className="max-h-[420px] space-y-2 overflow-y-auto">
              {bootstrap.recentReturns.map((r) => (
                <div
                  key={`${r.returnType}-${r.id}`}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">
                      {r.returnType === "sales" ? "مرتجع بيع" : "مرتجع شراء"} •{" "}
                      {r.returnNumber}
                    </p>
                    <p className="text-slate-500 dark:text-slate-400">
                      {r.partyName || "نقدي عام"} • {r.method}
                    </p>
                  </div>
                  <span className="font-extrabold text-amber-600 dark:text-amber-400">
                    {r.totalAmount} ج.م
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
