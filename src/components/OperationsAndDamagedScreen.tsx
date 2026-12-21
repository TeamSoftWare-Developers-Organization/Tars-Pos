import React, { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  AlertOctagon,
  Banknote,
  CheckCircle2,
  CreditCard,
  Landmark,
  Plus,
  Truck,
} from "lucide-react";
import type {
  OpenShiftDto,
  OperationsLogsDto,
  PosProductDto,
  SupplierDto,
} from "../tauri-types";
import {
  createPurchaseCreditInvoice,
  createTransportExpense,
  getOperationsLogs,
  getReturnsBootstrapData,
  recordDamagedInventory,
} from "../services/tauriApi";

interface OperationsAndDamagedScreenProps {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  defaultWarehouseId: number;
  onRefreshData: () => Promise<void>;
}

export const OperationsAndDamagedScreen: React.FC<
  OperationsAndDamagedScreenProps
> = ({ openShift, products, defaultWarehouseId, onRefreshData }) => {
  const [subTab, setSubTab] = useState<"transport" | "credit_purchase" | "damaged">(
    "transport"
  );
  const [logs, setLogs] = useState<OperationsLogsDto>({
    transportExpenses: [],
    damagedRecords: [],
  });
  const [suppliers, setSuppliers] = useState<SupplierDto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Transport state
  const [trnMethod, setTrnMethod] = useState<"cash" | "bank_transfer">("cash");
  const [trnAmount, setTrnAmount] = useState("");
  const [trnCarrier, setTrnCarrier] = useState("");
  const [trnRef, setTrnRef] = useState("");
  const [trnNotes, setTrnNotes] = useState("");

  // Damaged state
  const [dmgProductId, setDmgProductId] = useState<number | "">("");
  const [dmgQty, setDmgQty] = useState("1");
  const [dmgReason, setDmgReason] = useState("");

  // Purchase Credit Invoice state
  const [purSupplierId, setPurSupplierId] = useState<number | "">("");
  const [purProductId, setPurProductId] = useState<number | "">("");
  const [purQty, setPurQty] = useState("1");
  const [purCost, setPurCost] = useState("");
  const [purPaid, setPurPaid] = useState("0");
  const [purDueDate, setPurDueDate] = useState("");
  const [purNotes, setPurNotes] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [opLogs, retData] = await Promise.all([
        getOperationsLogs(),
        getReturnsBootstrapData(),
      ]);
      setLogs(opLogs);
      setSuppliers(retData.suppliers);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const handleCreateTransport = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await createTransportExpense({
        dailyClosingId:
          trnMethod === "cash" ? (openShift?.id ?? null) : null,
        paymentMethodCode: trnMethod,
        amount: trnAmount,
        carrierName: trnCarrier.trim() || null,
        referenceNumber:
          trnMethod === "bank_transfer" ? trnRef.trim() : null,
        notes: trnNotes.trim() || null,
      });
      setSuccessMsg(
        `تم تسجيل مصروف النقل ${res.expenseNumber} بمبلغ ${res.amount} د.ل وتوليد القيد المزدوج.`
      );
      setTrnAmount("");
      setTrnCarrier("");
      setTrnRef("");
      setTrnNotes("");
      await Promise.all([loadData(), onRefreshData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecordDamaged = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dmgProductId) return;
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await recordDamagedInventory({
        warehouseId: defaultWarehouseId,
        productId: Number(dmgProductId),
        quantity: dmgQty,
        reason: dmgReason,
      });
      setSuccessMsg(
        `تم تسجيل التالف ${res.recordNumber} (${res.productName}) بقيمة خسارة ${res.totalLoss} د.ل.`
      );
      setDmgProductId("");
      setDmgQty("1");
      setDmgReason("");
      await Promise.all([loadData(), onRefreshData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreatePurchaseCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!purSupplierId || !purProductId) return;
    setError(null);
    setSuccessMsg(null);
    setSubmitting(true);
    try {
      const res = await createPurchaseCreditInvoice({
        supplierId: Number(purSupplierId),
        warehouseId: defaultWarehouseId,
        paidAmount: purPaid || "0",
        paymentMethodCode: "cash",
        dueDate: purDueDate || null,
        notes: purNotes.trim() || null,
        items: [
          {
            productId: Number(purProductId),
            quantity: purQty,
            unitCost: purCost,
          },
        ],
      });
      setSuccessMsg(
        `تم تسجيل فاتورة الشراء ${res.invoiceNumber} — الإجمالي: ${res.totalAmount} د.ل | الآجل للمورد: ${res.remainingAmount} د.ل`
      );
      setPurQty("1");
      setPurCost("");
      setPurPaid("0");
      setPurDueDate("");
      setPurNotes("");
      await Promise.all([loadData(), onRefreshData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation */}
      <div className="flex flex-wrap gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {[
          { id: "transport", label: "مصروفات النقل والشحن", icon: Truck },
          { id: "credit_purchase", label: "فواتير الشراء الآجلة", icon: CreditCard },
          { id: "damaged", label: "جرد التالف (Write-off)", icon: AlertOctagon },
        ].map((tab) => {
          const Icon = tab.icon;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(
                  tab.id as "transport" | "credit_purchase" | "damaged"
                );
                setError(null);
                setSuccessMsg(null);
              }}
              className={`flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-bold transition ${
                subTab === tab.id
                  ? "bg-amber-600 text-white shadow"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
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

      {subTab === "transport" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleCreateTransport}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <h3 className="border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
              تسجيل مصروف نقل / شحن جديد
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setTrnMethod("cash")}
                className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-sm font-bold ${
                  trnMethod === "cash"
                    ? "border-amber-600 bg-amber-600 text-white"
                    : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                }`}
              >
                <Banknote className="h-4 w-4" />
                <span>كاش من الدرج</span>
              </button>
              <button
                type="button"
                onClick={() => setTrnMethod("bank_transfer")}
                className={`flex items-center justify-center gap-2 rounded-xl border py-3 text-sm font-bold ${
                  trnMethod === "bank_transfer"
                    ? "border-sky-600 bg-sky-600 text-white"
                    : "border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800"
                }`}
              >
                <Landmark className="h-4 w-4" />
                <span>تحويل بنكي</span>
              </button>
            </div>
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={trnAmount}
              onChange={(e) => setTrnAmount(e.target.value)}
              placeholder="مبلغ مصروف النقل *"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              value={trnCarrier}
              onChange={(e) => setTrnCarrier(e.target.value)}
              placeholder="شركة الشحن / السائق"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            {trnMethod === "bank_transfer" && (
              <input
                type="text"
                required
                value={trnRef}
                onChange={(e) => setTrnRef(e.target.value)}
                placeholder="رقم مرجع التحويل *"
                className="w-full rounded-xl border border-sky-300 bg-white px-4 py-2.5 text-sm dark:border-sky-700 dark:bg-slate-800 dark:text-white"
              />
            )}
            <input
              type="text"
              value={trnNotes}
              onChange={(e) => setTrnNotes(e.target.value)}
              placeholder="ملاحظات إضافية"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-emerald-600 py-3.5 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
            >
              {submitting ? "جاري الحفظ..." : "اعتماد مصروف النقل"}
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <h3 className="mb-3 border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
              سجل مصروفات النقل
            </h3>
            <div className="max-h-96 space-y-2 overflow-y-auto">
              {logs.transportExpenses.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div>
                    <p className="font-bold">
                      {t.expenseNumber} • {t.carrierName || "نقل عام"}
                    </p>
                    <p className="text-slate-500">
                      {t.paymentMethodCode === "cash" ? "كاش" : "تحويل بنكي"} •{" "}
                      {new Date(t.createdAt).toLocaleString("ar-EG")}
                    </p>
                  </div>
                  <span className="font-extrabold text-rose-600">
                    -{t.amount} د.ل
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {subTab === "credit_purchase" && (
        <form
          onSubmit={handleCreatePurchaseCredit}
          className="mx-auto max-w-2xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
        >
          <h3 className="border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
            إنشاء فاتورة شراء آجلة (تحديث المخزون وحساب المورد)
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <select
              required
              value={purSupplierId}
              onChange={(e) =>
                setPurSupplierId(e.target.value ? Number(e.target.value) : "")
              }
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">-- اختر المورد * --</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} (رصيد: {s.currentBalance})
                </option>
              ))}
            </select>
            <select
              required
              value={purProductId}
              onChange={(e) => {
                const id = e.target.value ? Number(e.target.value) : "";
                setPurProductId(id);
                const prod = products.find((p) => p.id === id);
                if (prod) setPurCost(prod.costPrice);
              }}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">-- اختر الصنف * --</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
            <input
              type="number"
              step="0.001"
              min="0.001"
              required
              value={purQty}
              onChange={(e) => setPurQty(e.target.value)}
              placeholder="الكمية *"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="number"
              step="0.01"
              min="0.01"
              required
              value={purCost}
              onChange={(e) => setPurCost(e.target.value)}
              placeholder="سعر تكلفة الوحدة *"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="number"
              step="0.01"
              min="0"
              value={purPaid}
              onChange={(e) => setPurPaid(e.target.value)}
              placeholder="المدفوع نقداً (0 للآجل الكامل)"
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="date"
              value={purDueDate}
              onChange={(e) => setPurDueDate(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
              title="تاريخ الاستحقاق"
            />
          </div>
          <input
            type="text"
            value={purNotes}
            onChange={(e) => setPurNotes(e.target.value)}
            placeholder="ملاحظات فاتورة الشراء"
            className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
          />
          <button
            type="submit"
            disabled={submitting}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-600 py-3.5 text-sm font-bold text-white shadow hover:bg-amber-700 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            <span>{submitting ? "جاري الحفظ..." : "اعتماد فاتورة الشراء الآجلة"}</span>
          </button>
        </form>
      )}

      {subTab === "damaged" && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <form
            onSubmit={handleRecordDamaged}
            className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5"
          >
            <h3 className="border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
              تسجيل تالف مخزني (Write-off)
            </h3>
            <select
              required
              value={dmgProductId}
              onChange={(e) =>
                setDmgProductId(e.target.value ? Number(e.target.value) : "")
              }
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            >
              <option value="">-- اختر الصنف التالف * --</option>
              {products
                .filter((p) => p.productType !== "service")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (المتاح: {p.stockQuantity})
                  </option>
                ))}
            </select>
            <input
              type="number"
              step="0.001"
              min="0.001"
              required
              value={dmgQty}
              onChange={(e) => setDmgQty(e.target.value)}
              placeholder="الكمية التالفة *"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-3 text-base font-bold dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <input
              type="text"
              required
              value={dmgReason}
              onChange={(e) => setDmgReason(e.target.value)}
              placeholder="سبب التلف (مثال: كسر أثناء النقل / انتهاء صلاحية) *"
              className="w-full rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800 dark:text-white"
            />
            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-xl bg-rose-600 py-3.5 text-sm font-bold text-white shadow hover:bg-rose-700 disabled:opacity-50"
            >
              {submitting ? "جاري الخصم..." : "اعتماد التالف وخصم المخزون"}
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
            <h3 className="mb-3 border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
              سجل جرد التالف
            </h3>
            <div className="max-h-96 space-y-2 overflow-y-auto">
              {logs.damagedRecords.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div>
                    <p className="font-bold">
                      {d.recordNumber} • {d.productName} ({d.quantity})
                    </p>
                    <p className="text-slate-500">
                      السبب: {d.reason} •{" "}
                      {new Date(d.damagedAt).toLocaleString("ar-EG")}
                    </p>
                  </div>
                  <span className="font-extrabold text-rose-600">
                    خسارة: {d.totalLoss} د.ل
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
