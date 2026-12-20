import React, { useMemo, useState } from "react";
import {
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  Pencil,
  Plus,
  Trash2,
  Truck,
} from "lucide-react";
import type {
  InventoryProductRow,
  InventoryStockRow,
  InventorySupplierRow,
  InventoryWarehouseRow,
  InventoryWorkspaceService,
} from "../services/inventory-adapter.service";

export type ActiveInventoryTab = "products" | "purchases" | "suppliers" | "periodic";

interface InventoryWorkspacePageProps {
  initialTab?: ActiveInventoryTab;
  service?: InventoryWorkspaceService;
  onDataChanged?: () => Promise<void> | void;
  initialProducts?: InventoryProductRow[];
  initialSuppliers?: InventorySupplierRow[];
  initialWarehouses?: InventoryWarehouseRow[];
  initialStocks?: InventoryStockRow[];
}

export function InventoryWorkspacePage({
  initialTab = "products",
  service,
  onDataChanged,
  initialProducts = [],
  initialSuppliers = [],
  initialWarehouses = [{ id: 1, code: "WH_MAIN", name: "المخزن الرئيسي", isMain: true }],
  initialStocks = [],
}: InventoryWorkspacePageProps) {
  const [subTab, setSubTab] = useState<ActiveInventoryTab>(initialTab);

  React.useEffect(() => {
    setSubTab(initialTab);
  }, [initialTab]);
  const [productsList, setProductsList] =
    useState<InventoryProductRow[]>(initialProducts);
  const [suppliersList, setSuppliersList] =
    useState<InventorySupplierRow[]>(initialSuppliers);
  const [warehousesList, setWarehousesList] =
    useState<InventoryWarehouseRow[]>(initialWarehouses);
  const [stocksList, setStocksList] = useState<InventoryStockRow[]>(initialStocks);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // نموذج إضافة / تعديل صنف
  const [editingProductId, setEditingProductId] = useState<number | null>(null);
  const [newSku, setNewSku] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"spare_part" | "oil" | "accessory" | "service">("oil");
  const [newViscosity, setNewViscosity] = useState("");
  const [newOem, setNewOem] = useState("");
  const [newCost, setNewCost] = useState("0.00");
  const [newSell, setNewSell] = useState("0.00");

  // نموذج إضافة مورد
  const [supName, setSupName] = useState("");
  const [supPhone, setSupPhone] = useState("");
  const [supCompany, setSupCompany] = useState("");

  // نموذج فاتورة مشتريات
  const [purchaseInvNo, setPurchaseInvNo] = useState("");
  const [purchaseSupplierId, setPurchaseSupplierId] = useState<number | "">("");
  const [purchaseWarehouseId, setPurchaseWarehouseId] = useState<number>(
    warehousesList[0]?.id ?? 1
  );
  const [purchaseProductId, setPurchaseProductId] = useState<number>(
    productsList[0]?.id ?? 0
  );
  const [purchaseQty, setPurchaseQty] = useState("1");
  const [purchaseUnitCost, setPurchaseUnitCost] = useState("0.00");
  const [purchasePaid, setPurchasePaid] = useState("0.00");

  // نموذج الجرد الدوري
  const [countWarehouseId, setCountWarehouseId] = useState<number>(
    warehousesList[0]?.id ?? 1
  );
  const [actualCounts, setActualCounts] = useState<Record<number, string>>({});

  const stockMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of stocksList) {
      map.set(`${s.warehouseId}:${s.productId}`, s.quantity);
    }
    return map;
  }, [stocksList]);

  const reloadData = async () => {
    if (!service) return;
    const data = await service.fetchWorkspaceData();
    setProductsList(data.products);
    setSuppliersList(data.suppliers);
    setWarehousesList(data.warehouses);
    setStocksList(data.stocks);
    if (data.warehouses.length > 0) {
      setPurchaseWarehouseId((prev) =>
        data.warehouses.some((w) => w.id === prev) ? prev : data.warehouses[0].id
      );
      setCountWarehouseId((prev) =>
        data.warehouses.some((w) => w.id === prev) ? prev : data.warehouses[0].id
      );
    }
    if (data.products.length > 0) {
      setPurchaseProductId((prev) =>
        data.products.some((p) => p.id === prev) ? prev : data.products[0].id
      );
    }
  };

  React.useEffect(() => {
    if (!service) return;
    reloadData().catch((err) => {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    });
  }, [service]);

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service) return setErrorMsg("لم يتم ربط خدمة قاعدة البيانات (service).");
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      if (editingProductId !== null) {
        if (!service.updateProduct) {
          throw new Error("خدمة تعديل الأصناف غير مفعّلة.");
        }
        await service.updateProduct({
          id: editingProductId,
          sku: newSku,
          name: newName,
          productType: newType,
          oemNumber: newOem || undefined,
          viscosityGrade: newViscosity || undefined,
          costPrice: newCost,
          sellingPrice: newSell,
        });
        setEditingProductId(null);
        setStatusMsg("تم تعديل الصنف بنجاح.");
      } else {
        await service.createProduct({
          sku: newSku,
          name: newName,
          productType: newType,
          oemNumber: newOem || undefined,
          viscosityGrade: newViscosity || undefined,
          costPrice: newCost,
          sellingPrice: newSell,
        });
        setStatusMsg("تمت إضافة الصنف بنجاح.");
      }
      setNewSku("");
      setNewName("");
      setNewOem("");
      setNewViscosity("");
      setNewCost("0.00");
      setNewSell("0.00");
      await reloadData();
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartEditProduct = (p: InventoryProductRow) => {
    setEditingProductId(p.id);
    setNewSku(p.sku);
    setNewName(p.name);
    setNewType(
      (p.productType as "spare_part" | "oil" | "accessory" | "service") || "oil"
    );
    setNewOem(p.oemNumber ?? "");
    setNewViscosity(p.viscosityGrade ?? "");
    setNewCost(p.costPrice);
    setNewSell(p.sellingPrice);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const handleCancelEditProduct = () => {
    setEditingProductId(null);
    setNewSku("");
    setNewName("");
    setNewOem("");
    setNewViscosity("");
    setNewCost("0.00");
    setNewSell("0.00");
  };

  const handleDeleteProduct = async (p: InventoryProductRow) => {
    if (!service?.deleteProduct) {
      return setErrorMsg("خدمة حذف الأصناف غير مفعّلة.");
    }
    if (!window.confirm(`هل أنت متأكد من حذف الصنف "${p.name}" (${p.sku})؟`)) {
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.deleteProduct(p.id);
      if (editingProductId === p.id) {
        handleCancelEditProduct();
      }
      await reloadData();
      if (onDataChanged) await onDataChanged();
      setStatusMsg(`تم حذف الصنف "${p.name}" بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service) return setErrorMsg("لم يتم ربط خدمة قاعدة البيانات (service).");
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.createSupplier({
        name: supName,
        phone: supPhone || undefined,
        companyName: supCompany || undefined,
      });
      setSupName("");
      setSupPhone("");
      setSupCompany("");
      await reloadData();
      setStatusMsg("تمت إضافة المورد بنجاح.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service) return setErrorMsg("لم يتم ربط خدمة قاعدة البيانات (service).");
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.createPurchaseInvoice({
        invoiceNumber: purchaseInvNo.trim() || `PINV-${Date.now()}`,
        supplierId: purchaseSupplierId ? Number(purchaseSupplierId) : undefined,
        warehouseId: purchaseWarehouseId,
        paidAmount: Number.parseFloat(purchasePaid) || 0,
        items: [
          {
            productId: purchaseProductId,
            quantity: Number.parseFloat(purchaseQty) || 0,
            unitCost: Number.parseFloat(purchaseUnitCost) || 0,
          },
        ],
      });
      setPurchaseInvNo("");
      await reloadData();
      if (onDataChanged) await onDataChanged();
      setStatusMsg("تم تسجيل فاتورة المشتريات وتحديث رصيد المخزن والجرد المستمر بنجاح.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConductPeriodicCount = async () => {
    if (!service) return setErrorMsg("لم يتم ربط خدمة قاعدة البيانات (service).");
    const items = Object.entries(actualCounts)
      .filter(([, val]) => val.trim() !== "")
      .map(([productId, val]) => ({
        productId: Number(productId),
        actualQuantity: Number.parseFloat(val) || 0,
      }));

    if (items.length === 0) {
      return setErrorMsg("أدخل الكمية الفعلية لصنف واحد على الأقل لتنفيذ الجرد الدوري.");
    }

    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.conductPeriodicInventory({
        warehouseId: countWarehouseId,
        items,
        notes: "جرد دوري وتسوية فروقات من واجهة المخزون",
      });
      setActualCounts({});
      await reloadData();
      if (onDataChanged) await onDataChanged();
      setStatusMsg("تم اعتماد الجرد الدوري وتسوية الفروقات في المخزن بنجاح.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      {/* شريط الأقسام الفرعية */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        {(
          [
            ["products", "قطع الغيار والزيوت", Boxes],
            ["purchases", "فواتير المشتريات", FilePlus2],
            ["suppliers", "الموردون", Truck],
            ["periodic", "الجرد الدوري والفروقات", ClipboardCheck],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-bold transition ${
              subTab === key
                ? "bg-amber-600 text-white shadow"
                : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
            }`}
          >
            <Icon className="h-4 w-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-sm font-semibold text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* 1. قسم الزيوت والفلاتر */}
      {subTab === "products" && (
        <div className="space-y-5">
          <form
            onSubmit={handleAddProduct}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              required
              placeholder="رمز الصنف (SKU)"
              value={newSku}
              onChange={(e) => setNewSku(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              required
              placeholder="اسم الزيت أو الفلتر"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={newType}
              onChange={(e) =>
                setNewType(
                  e.target.value as "spare_part" | "oil" | "accessory" | "service"
                )
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="oil">زيت محرك / سوائل</option>
              <option value="spare_part">فلتر (زيت / هواء / وقود / مكيف)</option>
              <option value="accessory">إضافات ومواد صيانة</option>
              <option value="service">خدمة تغيير زيت / مصنعية</option>
            </select>
            <input
              placeholder="اللزوجة (5W-30) أو رقم الفلتر"
              value={newType === "oil" ? newViscosity : newOem}
              onChange={(e) =>
                newType === "oil"
                  ? setNewViscosity(e.target.value)
                  : setNewOem(e.target.value)
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="number"
              step="0.01"
              placeholder="سعر التكلفة"
              value={newCost}
              onChange={(e) => setNewCost(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="number"
              step="0.01"
              placeholder="سعر البيع"
              value={newSell}
              onChange={(e) => setNewSell(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={busy}
                className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold text-white ${
                  editingProductId !== null
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-amber-600 hover:bg-amber-700"
                }`}
              >
                {editingProductId !== null ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>حفظ التعديل</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4" />
                    <span>إضافة صنف جديد</span>
                  </>
                )}
              </button>
              {editingProductId !== null && (
                <button
                  type="button"
                  onClick={handleCancelEditProduct}
                  className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-200"
                >
                  إلغاء
                </button>
              )}
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 font-extrabold">قائمة الأصناف ({productsList.length})</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="py-2">SKU</th>
                    <th className="py-2">الاسم</th>
                    <th className="py-2">النوع</th>
                    <th className="py-2">التكلفة</th>
                    <th className="py-2">البيع</th>
                    <th className="py-2 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {productsList.map((p) => (
                    <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/50">
                      <td className="py-2 font-mono text-xs">{p.sku}</td>
                      <td className="py-2 font-semibold">{p.name}</td>
                      <td className="py-2 text-xs">
                        {p.productType === "oil"
                          ? "زيت / سوائل"
                          : p.productType === "spare_part"
                            ? "فلتر"
                            : p.productType === "service"
                              ? "خدمة"
                              : "إضافات"}
                      </td>
                      <td className="py-2 font-mono">{p.costPrice}</td>
                      <td className="py-2 font-mono font-bold">{p.sellingPrice}</td>
                      <td className="py-2">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleStartEditProduct(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteProduct(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>حذف</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 2. قسم فواتير المشتريات */}
      {subTab === "purchases" && (
        <form
          onSubmit={handleCreatePurchase}
          className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3 dark:border-slate-800 dark:bg-slate-900"
        >
          <input
            placeholder="رقم فاتورة المشتريات (اختياري)"
            value={purchaseInvNo}
            onChange={(e) => setPurchaseInvNo(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <select
            value={purchaseSupplierId}
            onChange={(e) =>
              setPurchaseSupplierId(e.target.value ? Number(e.target.value) : "")
            }
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">اختر المورد</option>
            {suppliersList.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={purchaseWarehouseId}
            onChange={(e) => setPurchaseWarehouseId(Number(e.target.value))}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {warehousesList.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
          <select
            value={purchaseProductId}
            onChange={(e) => setPurchaseProductId(Number(e.target.value))}
            className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {productsList.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.sku})
              </option>
            ))}
          </select>
          <input
            type="number"
            step="0.1"
            placeholder="الكمية المورّدة"
            value={purchaseQty}
            onChange={(e) => setPurchaseQty(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="تكلفة الوحدة"
            value={purchaseUnitCost}
            onChange={(e) => setPurchaseUnitCost(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <input
            type="number"
            step="0.01"
            placeholder="المدفوع للمورد (0 للآجل بالكامل)"
            value={purchasePaid}
            onChange={(e) => setPurchasePaid(e.target.value)}
            className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-emerald-700 md:col-span-2"
          >
            تثبيت فاتورة المشتريات وتوريد المخزون
          </button>
        </form>
      )}

      {/* 3. قسم الموردين */}
      {subTab === "suppliers" && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddSupplier}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-4 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              required
              placeholder="اسم المورد"
              value={supName}
              onChange={(e) => setSupName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              placeholder="اسم الشركة"
              value={supCompany}
              onChange={(e) => setSupCompany(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              placeholder="رقم الهاتف"
              value={supPhone}
              onChange={(e) => setSupPhone(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700"
            >
              إضافة مورد
            </button>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 font-extrabold">الموردون ({suppliersList.length})</h3>
            <div className="space-y-2">
              {suppliersList.map((s) => (
                <div
                  key={s.id}
                  className="flex items-center justify-between rounded-xl border border-slate-100 p-3 text-sm dark:border-slate-800"
                >
                  <div>
                    <p className="font-bold">{s.name}</p>
                    <p className="text-xs text-slate-500">
                      {s.companyName ?? "—"} | {s.phone ?? "—"}
                    </p>
                  </div>
                  <span className="font-mono font-bold text-rose-600">
                    مستحق: {s.currentBalance}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 4. قسم الجرد الدوري والفروقات */}
      {subTab === "periodic" && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-extrabold">الجرد الدوري وتسوية فروقات المخزون</h3>
            <select
              value={countWarehouseId}
              onChange={(e) => setCountWarehouseId(Number(e.target.value))}
              className="rounded-xl border border-slate-300 px-3 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {warehousesList.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                  <th className="py-2">الصنف</th>
                  <th className="py-2">الرصيد النظامي</th>
                  <th className="py-2">الكمية الفعلية المعدودة</th>
                </tr>
              </thead>
              <tbody>
                {productsList.map((p) => {
                  const sysQty = stockMap.get(`${countWarehouseId}:${p.id}`) ?? "0.000";
                  return (
                    <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/50">
                      <td className="py-2 font-semibold">{p.name}</td>
                      <td className="py-2 font-mono">{sysQty}</td>
                      <td className="py-2">
                        <input
                          type="number"
                          step="0.001"
                          placeholder={sysQty}
                          value={actualCounts[p.id] ?? ""}
                          onChange={(e) =>
                            setActualCounts((prev) => ({
                              ...prev,
                              [p.id]: e.target.value,
                            }))
                          }
                          className="w-32 rounded-lg border border-slate-300 px-2 py-1 font-mono dark:border-slate-700 dark:bg-slate-950"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              disabled={busy}
              onClick={handleConductPeriodicCount}
              className="rounded-xl bg-amber-600 px-6 py-2.5 text-sm font-extrabold text-white hover:bg-amber-700"
            >
              اعتماد الجرد الدوري وتسوية الفروقات
            </button>
          </div>

          {/* قسم الجرد المستمر (حركة بحركة) */}
          <div className="mt-6 border-t border-slate-200 pt-5 dark:border-slate-800">
            <div className="mb-3 flex items-center justify-between">
              <div>
                <h4 className="font-extrabold text-slate-900 dark:text-white">
                  الجرد المستمر (رصيد المخزون الفوري حركة بحركة)
                </h4>
                <p className="text-xs text-slate-500">
                  يتحدّث تلقائياً مع كل فاتورة بيع، فاتورة مشتريات، مرتجع، أو تسوية جرد دوري.
                </p>
              </div>
              <span className="rounded-lg bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                نشط تلقائياً ({productsList.length} صنف)
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="py-2">SKU</th>
                    <th className="py-2">الزيت / الفلتر</th>
                    <th className="py-2">التصنيف</th>
                    <th className="py-2">الرصيد المتاح حالياً</th>
                    <th className="py-2">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {productsList.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-4 text-center text-xs text-slate-400">
                        لا توجد أصناف مسجلة بعد — أضف الزيوت والفلاتر من تبويب «الزيوت والفلاتر» لتظهر حركتها الفورية هنا.
                      </td>
                    </tr>
                  ) : (
                    productsList.map((p) => {
                      const qty = Number(stockMap.get(`${countWarehouseId}:${p.id}`) ?? "0");
                      const isLow = qty <= 5;
                      return (
                        <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/50">
                          <td className="py-2 font-mono text-xs">{p.sku}</td>
                          <td className="py-2 font-semibold">{p.name}</td>
                          <td className="py-2 text-xs text-slate-500">
                            {p.productType === "oil" ? "زيت / سوائل" : "فلتر / صيانة"}
                          </td>
                          <td className="py-2 font-mono font-bold">{qty.toFixed(3)}</td>
                          <td className="py-2">
                            <span
                              className={`rounded-md px-2 py-0.5 text-xs font-bold ${
                                isLow
                                  ? "bg-rose-100 text-rose-700"
                                  : "bg-emerald-100 text-emerald-700"
                              }`}
                            >
                              {isLow ? "منخفض — يلزم إعادة طلب" : "متوفر"}
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default InventoryWorkspacePage;
