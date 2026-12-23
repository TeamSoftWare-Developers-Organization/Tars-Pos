import React, { useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Tags,
  Trash2,
  Truck,
  X,
} from "lucide-react";
import type {
  CreditPurchaseInvoiceRow,
  CreditPurchaseStatementsRow,
  InventoryCategoryRow,
  InventoryProductRow,
  InventoryPurchaseInvoiceRow,
  InventoryStockRow,
  InventorySupplierRow,
  InventoryWarehouseRow,
  InventoryWorkspaceService,
} from "../services/inventory-adapter.service";

export type ActiveInventoryTab =
  | "products"
  | "categories"
  | "purchases"
  | "credit_statements"
  | "suppliers"
  | "periodic";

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

  // نموذج إضافة صنف
  const [newSku, setNewSku] = useState("");
  const [newBarcode, setNewBarcode] = useState("");
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<"spare_part" | "oil" | "accessory" | "service">("oil");
  const [newViscosity, setNewViscosity] = useState("");
  const [newOem, setNewOem] = useState("");
  const [newCost, setNewCost] = useState("0.00");
  const [newSell, setNewSell] = useState("0.00");
  const [newMinStock, setNewMinStock] = useState("5.00");
  const [newUnitsPerBox, setNewUnitsPerBox] = useState("1");
  const [newBoxPrice, setNewBoxPrice] = useState("");

  // نافذة تعديل الصنف (Modal) ونافذة تأكيد الحذف
  const [editModalProduct, setEditModalProduct] = useState<InventoryProductRow | null>(null);
  const [editSku, setEditSku] = useState("");
  const [editBarcode, setEditBarcode] = useState("");
  const [editName, setEditName] = useState("");
  const [editType, setEditType] = useState<"spare_part" | "oil" | "accessory" | "service">("oil");
  const [editViscosity, setEditViscosity] = useState("");
  const [editOem, setEditOem] = useState("");
  const [editCost, setEditCost] = useState("0.00");
  const [editSell, setEditSell] = useState("0.00");
  const [editMinStock, setEditMinStock] = useState("5.00");
  const [editUnitsPerBox, setEditUnitsPerBox] = useState("1");
  const [editBoxPrice, setEditBoxPrice] = useState("");
  const [editStockQty, setEditStockQty] = useState("");
  const [deleteConfirmProduct, setDeleteConfirmProduct] = useState<InventoryProductRow | null>(null);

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
  const [purchaseLookup, setPurchaseLookup] = useState("");
  const [purchaseUnitMode, setPurchaseUnitMode] = useState<"piece" | "box">("piece");
  const [purchaseUnitsPerBox, setPurchaseUnitsPerBox] = useState("1");
  const [purchaseBoxSellingPrice, setPurchaseBoxSellingPrice] = useState("");
  const [purchaseQty, setPurchaseQty] = useState("1");
  const [purchaseUnitCost, setPurchaseUnitCost] = useState("0.00");
  const [purchasePaid, setPurchasePaid] = useState("0.00");
  const [purchaseDraftItems, setPurchaseDraftItems] = useState<
    Array<{
      localId: string;
      productId: number;
      productName: string;
      sku: string;
      unitMode: "piece" | "box";
      unitsPerBox: number;
      rawQty: number;
      effectiveQty: number;
      effectiveUnitCost: number;
      lineTotal: number;
    }>
  >([]);
  const [purchaseInvoicesList, setPurchaseInvoicesList] = useState<
    InventoryPurchaseInvoiceRow[]
  >([]);
  const [printingPurchaseInvoice, setPrintingPurchaseInvoice] =
    useState<InventoryPurchaseInvoiceRow | null>(null);

  // كشوفات فواتير الشراء الآجلة
  const [creditFilterSupplierId, setCreditFilterSupplierId] = useState<number | "all">("all");
  const [creditFilterStatus, setCreditFilterStatus] = useState<"all" | "unpaid" | "partial" | "paid">("all");
  const [creditDateFrom, setCreditDateFrom] = useState("");
  const [creditDateTo, setCreditDateTo] = useState("");
  const [creditStatements, setCreditStatements] = useState<CreditPurchaseStatementsRow | null>(null);
  const [payingInvoice, setPayingInvoice] = useState<CreditPurchaseInvoiceRow | null>(null);
  const [payAmount, setPayAmount] = useState("");
  const [payMethod, setPayMethod] = useState<"cash" | "bank_transfer">("cash");
  const [payNotes, setPayNotes] = useState("");
  const [categoriesList, setCategoriesList] = useState<InventoryCategoryRow[]>(
    []
  );
  const [catName, setCatName] = useState("");
  const [catDesc, setCatDesc] = useState("");
  const [newCategoryId, setNewCategoryId] = useState<number | "">("");

  // نموذج الجرد الدوري
  const [countWarehouseId, setCountWarehouseId] = useState<number>(
    warehousesList[0]?.id ?? 1
  );
  const [actualCounts, setActualCounts] = useState<Record<number, string>>({});

  // حالة تصفية الأصناف حسب التصنيف
  const [selectedCategoryFilter, setSelectedCategoryFilter] = useState<number | "all">("all");
  const filteredProductsList = useMemo(() => {
    if (selectedCategoryFilter === "all") return productsList;
    return productsList.filter((p) => Number(p.categoryId || 0) === selectedCategoryFilter);
  }, [productsList, selectedCategoryFilter]);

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
    setPurchaseInvoicesList(data.purchaseInvoices ?? []);
    setCategoriesList(data.categories ?? []);
    if (data.warehouses.length > 0) {
      setPurchaseWarehouseId((prev) =>
        data.warehouses.some((w) => w.id === prev) ? prev : data.warehouses[0].id
      );
      setCountWarehouseId((prev) =>
        data.warehouses.some((w) => w.id === prev) ? prev : data.warehouses[0].id
      );
    }
    if (data.products.length > 0) {
      const nextProd =
        data.products.find((p) => p.id === purchaseProductId) ?? data.products[0];
      setPurchaseProductId(nextProd.id);
      const boxVal = Number(nextProd.unitsPerBox);
      setPurchaseUnitsPerBox(Number.isFinite(boxVal) && boxVal > 0 ? String(boxVal) : "1");
      setPurchaseBoxSellingPrice(nextProd.boxSellingPrice ?? "");
      setPurchaseUnitCost((prev) =>
        !prev || Number.parseFloat(prev) === 0 ? nextProd.costPrice || "0.00" : prev
      );
    } else {
      setPurchaseUnitsPerBox("1");
      setPurchaseBoxSellingPrice("");
    }
  };

  const loadCreditStatements = async () => {
    if (!service?.getCreditPurchaseStatements) return;
    try {
      const res = await service.getCreditPurchaseStatements({
        supplierId: creditFilterSupplierId === "all" ? null : creditFilterSupplierId,
        paymentStatus: creditFilterStatus,
        dateFrom: creditDateFrom || undefined,
        dateTo: creditDateTo || undefined,
      });
      setCreditStatements(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  React.useEffect(() => {
    if (subTab === "credit_statements") {
      loadCreditStatements();
    }
  }, [subTab, creditFilterSupplierId, creditFilterStatus, creditDateFrom, creditDateTo]);

  const applySelectedPurchaseProduct = (
    prod: InventoryProductRow | undefined,
    qtyOverride?: string
  ) => {
    if (!prod) {
      setPurchaseUnitsPerBox("1");
      setPurchaseBoxSellingPrice("");
      return;
    }
    setPurchaseProductId(prod.id);
    const boxNum = Number(prod.unitsPerBox);
    const safeBox = Number.isFinite(boxNum) && boxNum > 0 ? String(boxNum) : "1";
    setPurchaseUnitsPerBox(safeBox);
    setPurchaseBoxSellingPrice(prod.boxSellingPrice ?? "");
    const safeCost =
      prod.costPrice && !Number.isNaN(Number(prod.costPrice)) ? prod.costPrice : "0.00";
    setPurchaseUnitCost(safeCost);
    const qtyNum = Number.parseFloat(qtyOverride ?? purchaseQty) || 1;
    if (!purchaseQty) setPurchaseQty("1");
    const costNum = Number.parseFloat(safeCost) || 0;
    const factor =
      purchaseUnitMode === "box" ? Math.max(1, Number.parseFloat(safeBox) || 1) : 1;
    setPurchasePaid((qtyNum * factor * costNum).toFixed(2));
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
      await service.createProduct({
        sku: newSku,
        barcode: newBarcode || undefined,
        name: newName,
        productType: newType,
        oemNumber: newOem || undefined,
        viscosityGrade: newViscosity || undefined,
        costPrice: newCost,
        sellingPrice: newSell,
        minStockAlert: newMinStock || "5.00",
        unitsPerBox: newUnitsPerBox || "1",
        boxSellingPrice: newBoxPrice || undefined,
        categoryId: newCategoryId ? Number(newCategoryId) : null,
      });
      setStatusMsg("تمت إضافة الصنف بنجاح.");
      setNewSku("");
      setNewBarcode("");
      setNewName("");
      setNewOem("");
      setNewViscosity("");
      setNewCost("0.00");
      setNewSell("0.00");
      setNewMinStock("5.00");
      setNewUnitsPerBox("1");
      setNewBoxPrice("");
      setNewCategoryId("");
      await reloadData();
      if (onDataChanged) await onDataChanged();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStartEditProduct = (p: InventoryProductRow) => {
    const mainWhId = warehousesList.find((w) => w.isMain)?.id ?? warehousesList[0]?.id ?? 1;
    const currentQty = stockMap.get(`${mainWhId}:${p.id}`) ?? "0.000";
    setEditModalProduct(p);
    setEditSku(p.sku);
    setEditBarcode(p.barcode ?? "");
    setEditName(p.name);
    setEditType(
      (p.productType as "spare_part" | "oil" | "accessory" | "service") || "oil"
    );
    setEditOem(p.oemNumber ?? "");
    setEditViscosity(p.viscosityGrade ?? "");
    setEditCost(p.costPrice);
    setEditSell(p.sellingPrice);
    setEditMinStock(p.minStockAlert || "5.00");
    setEditUnitsPerBox(p.unitsPerBox || "1");
    setEditBoxPrice(p.boxSellingPrice ?? "");
    setEditStockQty(currentQty);
    setErrorMsg(null);
    setStatusMsg(null);
  };

  const handleSaveEditModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editModalProduct || !service?.updateProduct) {
      return setErrorMsg("خدمة تعديل الأصناف غير مفعّلة.");
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.updateProduct({
        id: editModalProduct.id,
        sku: editSku,
        barcode: editBarcode || undefined,
        name: editName,
        productType: editType,
        oemNumber: editOem || undefined,
        viscosityGrade: editViscosity || undefined,
        costPrice: editCost,
        sellingPrice: editSell,
        minStockAlert: editMinStock || "5.00",
        unitsPerBox: editUnitsPerBox || "1",
        boxSellingPrice: editBoxPrice || undefined,
        stockQuantity: editStockQty,
      });
      setEditModalProduct(null);
      await reloadData();
      if (onDataChanged) await onDataChanged();
      setStatusMsg(`تم تعديل بيانات الصنف "${editName}" بنجاح.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmDeleteProduct = async () => {
    if (!deleteConfirmProduct || !service?.deleteProduct) {
      return setErrorMsg("خدمة حذف الأصناف غير مفعّلة.");
    }
    const target = deleteConfirmProduct;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.deleteProduct(target.id);
      setDeleteConfirmProduct(null);
      await reloadData();
      if (onDataChanged) await onDataChanged();
      setStatusMsg(`تم أرشفة وإخفاء الصنف "${target.name}" بنجاح مع بقاء سجلاته في التقارير.`);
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

  const purchaseDraftTotal = useMemo(
    () => purchaseDraftItems.reduce((sum, item) => sum + item.lineTotal, 0),
    [purchaseDraftItems]
  );

  const handleAddToPurchaseDraft = () => {
    setErrorMsg(null);
    setStatusMsg(null);
    const selectedProd = productsList.find((p) => p.id === purchaseProductId);
    if (!selectedProd) {
      return setErrorMsg("يرجى اختيار صنف أولاً لإضافته إلى القائمة المؤقتة.");
    }
    const rawQty = Number.parseFloat(purchaseQty) || 0;
    if (rawQty <= 0) {
      return setErrorMsg("يرجى إدخال كمية أكبر من الصفر.");
    }
    const boxFactor = Math.max(1, Number.parseFloat(purchaseUnitsPerBox) || 1);
    const effectiveQty = purchaseUnitMode === "box" ? rawQty * boxFactor : rawQty;
    const rawCost = Number.parseFloat(purchaseUnitCost) || 0;
    const effectiveUnitCost =
      purchaseUnitMode === "box" && boxFactor > 1 ? rawCost / boxFactor : rawCost;
    const lineTotal = Number((effectiveQty * effectiveUnitCost).toFixed(2));

    setPurchaseDraftItems((prev) => {
      const existingIdx = prev.findIndex((it) => it.productId === selectedProd.id);
      let next: typeof prev;
      if (existingIdx >= 0) {
        next = prev.map((it, idx) => {
          if (idx !== existingIdx) return it;
          const nextEffectiveQty = Number((it.effectiveQty + effectiveQty).toFixed(3));
          const nextRawQty = Number((it.rawQty + rawQty).toFixed(3));
          const nextLineTotal = Number((nextEffectiveQty * effectiveUnitCost).toFixed(2));
          return {
            ...it,
            rawQty: nextRawQty,
            effectiveQty: nextEffectiveQty,
            effectiveUnitCost,
            lineTotal: nextLineTotal,
          };
        });
      } else {
        next = [
          ...prev,
          {
            localId: `${selectedProd.id}-${Date.now()}`,
            productId: selectedProd.id,
            productName: selectedProd.name,
            sku: selectedProd.sku,
            unitMode: purchaseUnitMode,
            unitsPerBox: boxFactor,
            rawQty,
            effectiveQty,
            effectiveUnitCost,
            lineTotal,
          },
        ];
      }
      const nextTotal = next.reduce((sum, it) => sum + it.lineTotal, 0);
      setPurchasePaid(nextTotal.toFixed(2));
      return next;
    });

    setPurchaseLookup("");
    setPurchaseQty("1");
  };

  const handleRemovePurchaseDraftItem = (localId: string) => {
    setPurchaseDraftItems((prev) => {
      const next = prev.filter((it) => it.localId !== localId);
      const nextTotal = next.reduce((sum, it) => sum + it.lineTotal, 0);
      setPurchasePaid(nextTotal.toFixed(2));
      return next;
    });
  };

  const handleCreatePurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service) return setErrorMsg("لم يتم ربط خدمة قاعدة البيانات (service).");
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      let itemsPayload: Array<{
        productId: number;
        quantity: number;
        unitCost: number;
      }>;

      if (purchaseDraftItems.length > 0) {
        itemsPayload = purchaseDraftItems.map((it) => ({
          productId: it.productId,
          quantity: it.effectiveQty,
          unitCost: it.effectiveUnitCost,
        }));
      } else {
        const rawQty = Number.parseFloat(purchaseQty) || 0;
        const boxFactor = Math.max(1, Number.parseFloat(purchaseUnitsPerBox) || 1);
        const effectiveQty = purchaseUnitMode === "box" ? rawQty * boxFactor : rawQty;
        const rawCost = Number.parseFloat(purchaseUnitCost) || 0;
        const effectiveUnitCost =
          purchaseUnitMode === "box" && boxFactor > 1 ? rawCost / boxFactor : rawCost;
        if (effectiveQty <= 0) {
          throw new Error("يرجى إضافة صنف واحد على الأقل إلى القائمة المؤقتة أو إدخال كمية صحيحة.");
        }
        itemsPayload = [
          {
            productId: purchaseProductId,
            quantity: effectiveQty,
            unitCost: effectiveUnitCost,
          },
        ];
      }

      await service.createPurchaseInvoice({
        invoiceNumber: purchaseInvNo.trim() || `PINV-${Date.now()}`,
        supplierId: purchaseSupplierId ? Number(purchaseSupplierId) : undefined,
        warehouseId: purchaseWarehouseId,
        paidAmount: Number.parseFloat(purchasePaid) || 0,
        items: itemsPayload,
      });
      const submittedCount = itemsPayload.length;
      setPurchaseDraftItems([]);
      await reloadData();
      setPurchaseInvNo("");
      setPurchaseLookup("");
      setPurchaseSupplierId("");
      setPurchaseUnitMode("piece");
      setPurchaseUnitsPerBox("1");
      setPurchaseBoxSellingPrice("");
      setPurchaseQty("1");
      setPurchaseUnitCost("0.00");
      setPurchasePaid("0.00");
      if (onDataChanged) await onDataChanged();
      setStatusMsg(
        `تم تسجيل فاتورة المشتريات بنجاح (${submittedCount} ${
          submittedCount === 1 ? "صنف" : "أصناف"
        }) وتحديث رصيد المخزن والجرد المستمر.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!service?.createCategory) {
      return setErrorMsg("خدمة إضافة التصنيفات غير مرتبطة.");
    }
    if (!catName.trim()) {
      return setErrorMsg("يرجى إدخال اسم التصنيف.");
    }
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.createCategory({
        name: catName.trim(),
        description: catDesc.trim() || undefined,
      });
      setCatName("");
      setCatDesc("");
      await reloadData();
      setStatusMsg("تمت إضافة التصنيف بنجاح.");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteCategory = async (cat: InventoryCategoryRow) => {
    if (!service?.deleteCategory) return;
    if (!window.confirm(`هل تريد حذف التصنيف "${cat.name}"؟`)) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await service.deleteCategory(cat.id);
      await reloadData();
      setStatusMsg(`تم حذف التصنيف "${cat.name}".`);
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
            ["products", "الأصناف", Boxes],
            ["categories", "التصنيفات", Tags],
            ["purchases", "فواتير المشتريات", FilePlus2],
            ["credit_statements", "كشوفات الشراء الآجلة", FileSpreadsheet],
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
            <input
              placeholder="الباركود (Barcode)"
              value={newBarcode}
              onChange={(e) => setNewBarcode(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="number"
              step="0.01"
              placeholder="الحد الأدنى للتنبيه"
              value={newMinStock}
              onChange={(e) => setNewMinStock(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="number"
              step="1"
              min="1"
              placeholder="عدد القطع بالصندوق"
              value={newUnitsPerBox}
              onChange={(e) => setNewUnitsPerBox(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="number"
              step="0.01"
              placeholder="سعر بيع الصندوق (اختياري)"
              value={newBoxPrice}
              onChange={(e) => setNewBoxPrice(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex gap-2 md:col-span-2">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة صنف جديد</span>
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold">
                قائمة الأصناف ({filteredProductsList.length})
              </h3>
              <div className="flex items-center gap-2">
                <select
                  value={selectedCategoryFilter}
                  onChange={(e) =>
                    setSelectedCategoryFilter(
                      e.target.value === "all" ? "all" : Number(e.target.value)
                    )
                  }
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="all">كل التصنيفات</option>
                  {categoriesList.map((cat) => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}
                    </option>
                  ))}
                </select>
                {selectedCategoryFilter !== "all" && (
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryFilter("all")}
                    className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                  >
                    عرض الكل
                  </button>
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="py-2">SKU</th>
                    <th className="py-2">الاسم</th>
                    <th className="py-2">التصنيف</th>
                    <th className="py-2">النوع</th>
                    <th className="py-2">التكلفة</th>
                    <th className="py-2">البيع</th>
                    <th className="py-2 text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredProductsList.map((p) => {
                    const resolvedCategoryName =
                      p.categoryName ||
                      categoriesList.find((c) => c.id === p.categoryId)?.name ||
                      "—";
                    return (
                    <tr key={p.id} className="border-b border-slate-100 dark:border-slate-800/50">
                      <td className="py-2 font-mono text-xs">{p.sku}</td>
                      <td className="py-2 font-semibold">{p.name}</td>
                      <td className="py-2 text-xs text-slate-600 dark:text-slate-300">
                        {resolvedCategoryName}
                      </td>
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
                            onClick={() => setDeleteConfirmProduct(p)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>حذف</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* قسم التصنيفات */}
      {subTab === "categories" && (
        <div className="space-y-4">
          <form
            onSubmit={handleAddCategory}
            className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3 dark:border-slate-800 dark:bg-slate-900"
          >
            <input
              required
              placeholder="اسم التصنيف (مثال: زيوت محركات، فلاتر زيت، إضافات)"
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              placeholder="وصف التصنيف (اختياري)"
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="submit"
              disabled={busy}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-bold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" />
              <span>إضافة تصنيف جديد</span>
            </button>
          </form>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                قائمة التصنيفات ({categoriesList.length})
              </h3>
              <button
                type="button"
                disabled={busy}
                onClick={() => void reloadData()}
                className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:text-slate-200"
              >
                تحديث
              </button>
            </div>
            {categoriesList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                لا توجد تصنيفات مضافة بعد. أضف أول تصنيف من الأعلى.
              </div>
            ) : (
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
                    <th className="px-3 py-2.5">اسم التصنيف</th>
                    <th className="px-3 py-2.5">الوصف</th>
                    <th className="px-3 py-2.5 text-center">الحالة</th>
                    <th className="px-3 py-2.5 text-center">عدد الأصناف</th>
                    <th className="px-3 py-2.5 text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {categoriesList.map((cat) => {
                    const countVal = Number.isFinite(Number(cat.itemsCount ?? cat.productsCount))
                      ? Number(cat.itemsCount ?? cat.productsCount)
                      : 0;
                    const activeFlag = cat.isActive ?? true;
                    return (
                    <tr key={cat.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2.5 font-bold text-slate-900 dark:text-white">
                        {cat.name}
                      </td>
                      <td className="px-3 py-2.5 text-slate-600 dark:text-slate-300">
                        {cat.description || "—"}
                      </td>
                      <td className="px-3 py-2.5 text-center">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            activeFlag
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : "bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
                          }`}
                        >
                          {activeFlag ? "نشط" : "معطّل"}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 text-center font-mono font-bold text-amber-700 dark:text-amber-400">
                        {countVal}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedCategoryFilter(cat.id);
                              setSubTab("products");
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:bg-sky-950/40 dark:text-sky-300"
                          >
                            <span>عرض الأصناف</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleDeleteCategory(cat)}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>حذف</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* 2. قسم فواتير المشتريات */}
      {subTab === "purchases" && (
        <div className="space-y-4">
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
            <input
              placeholder="بحث باركود / SKU لتعبئة الصنف والصندوق..."
              value={purchaseLookup}
              onChange={(e) => {
                const val = e.target.value;
                setPurchaseLookup(val);
                const q = val.trim().toLowerCase();
                if (!q) return;
                const matched = productsList.find(
                  (p) =>
                    p.sku.toLowerCase() === q ||
                    (p.barcode && p.barcode.toLowerCase() === q)
                );
                if (matched) {
                  applySelectedPurchaseProduct(matched);
                }
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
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
              onChange={(e) => {
                const nextId = Number(e.target.value);
                const selectedProd = productsList.find((p) => p.id === nextId);
                applySelectedPurchaseProduct(selectedProd);
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              {productsList.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <select
                value={purchaseUnitMode}
                onChange={(e) => {
                  const nextMode = e.target.value as "piece" | "box";
                  setPurchaseUnitMode(nextMode);
                  const qtyNum = Number.parseFloat(purchaseQty) || 0;
                  const costNum = Number.parseFloat(purchaseUnitCost) || 0;
                  const factor =
                    nextMode === "box"
                      ? Math.max(1, Number.parseFloat(purchaseUnitsPerBox) || 1)
                      : 1;
                  setPurchasePaid((qtyNum * factor * costNum).toFixed(2));
                }}
                className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-bold dark:border-slate-700 dark:bg-slate-950"
              >
                <option value="piece">قطعة</option>
                <option value="box">صندوق (Box)</option>
              </select>
              <input
                type="number"
                min="1"
                step="1"
                placeholder="معامل الصندوق (box)"
                value={purchaseUnitsPerBox}
                onChange={(e) => {
                  const val = e.target.value;
                  setPurchaseUnitsPerBox(val);
                  if (purchaseUnitMode === "box") {
                    const qtyNum = Number.parseFloat(purchaseQty) || 0;
                    const costNum = Number.parseFloat(purchaseUnitCost) || 0;
                    const factor = Math.max(1, Number.parseFloat(val) || 1);
                    setPurchasePaid((qtyNum * factor * costNum).toFixed(2));
                  }
                }}
                title="معامل الصندوق (يتعبأ تلقائياً من الصنف ويمكن تعديله)"
                className="w-28 rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
              />
            </div>
            <input
              type="number"
              step="0.1"
              placeholder={purchaseUnitMode === "box" ? "عدد الصناديق المورّدة" : "الكمية المورّدة"}
              value={purchaseQty}
              onChange={(e) => {
                const val = e.target.value;
                setPurchaseQty(val);
                const qtyNum = Number.parseFloat(val) || 0;
                const costNum = Number.parseFloat(purchaseUnitCost) || 0;
                const factor =
                  purchaseUnitMode === "box"
                    ? Math.max(1, Number.parseFloat(purchaseUnitsPerBox) || 1)
                    : 1;
                setPurchasePaid((qtyNum * factor * costNum).toFixed(2));
              }}
              className="rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            {purchaseBoxSellingPrice && (
              <div className="flex items-center rounded-xl border border-sky-200 bg-sky-50 px-3 py-2 text-xs font-bold text-sky-800 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-300">
                سعر بيع الصندوق المسجل: {purchaseBoxSellingPrice} د.ل
              </div>
            )}
            <input
              type="number"
              step="0.01"
              placeholder="تكلفة الوحدة"
              value={purchaseUnitCost}
              onChange={(e) => {
                const val = e.target.value;
                setPurchaseUnitCost(val);
                const qtyNum = Number.parseFloat(purchaseQty) || 0;
                const costNum = Number.parseFloat(val) || 0;
                setPurchasePaid((qtyNum * costNum).toFixed(2));
              }}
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
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <button
                type="button"
                disabled={busy}
                onClick={handleAddToPurchaseDraft}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-amber-700 disabled:opacity-60"
              >
                <Plus className="h-4 w-4" />
                <span>إضافة الصنف للقائمة المؤقتة</span>
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-sm font-extrabold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {purchaseDraftItems.length > 0
                    ? `تثبيت فاتورة المشتريات دفعة واحدة (${purchaseDraftItems.length} صنف)`
                    : "تثبيت فاتورة المشتريات وتوريد المخزون"}
                </span>
              </button>
            </div>
          </form>

          {/* قائمة الأصناف المؤقتة لإدخال مجموعة أصناف دفعة واحدة في فاتورة مشتريات */}
          <div className="rounded-2xl border-2 border-amber-200 bg-amber-50/40 p-5 shadow-sm dark:border-amber-900/50 dark:bg-amber-950/10">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                  قائمة الأصناف المؤقتة للفاتورة ({purchaseDraftItems.length})
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  أضف جميع الأصناف المورّدة هنا ثم اضغط على زر التثبيت مرة واحدة لإدراجها في فاتورة مشتريات واحدة.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-xl bg-white px-3 py-1.5 font-mono text-sm font-extrabold text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white">
                  الإجمالي: {purchaseDraftTotal.toFixed(2)} د.ل
                </span>
                {purchaseDraftItems.length > 0 && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setPurchaseDraftItems([]);
                        setPurchasePaid("0.00");
                      }}
                      className="rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                    >
                      تفريغ القائمة
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={(e) => void handleCreatePurchase(e)}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-1.5 text-xs font-extrabold text-white shadow hover:bg-emerald-700 disabled:opacity-60"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span>اعتماد الفاتورة دفعة واحدة ({purchaseDraftItems.length})</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {purchaseDraftItems.length === 0 ? (
              <div className="rounded-xl border border-dashed border-amber-300 bg-white/70 p-4 text-center text-xs font-semibold text-slate-500 dark:border-amber-900/60 dark:bg-slate-900/50 dark:text-slate-400">
                القائمة المؤقتة فارغة حالياً — اختر الصنف والكمية والتكلفة من الأعلى ثم اضغط &quot;إضافة الصنف للقائمة المؤقتة&quot;.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
                <table className="w-full min-w-[680px] border-collapse text-right text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                      <th className="px-3 py-2.5">#</th>
                      <th className="px-3 py-2.5">الصنف</th>
                      <th className="px-3 py-2.5 text-center">الوحدة</th>
                      <th className="px-3 py-2.5 text-center">الكمية (قطعة)</th>
                      <th className="px-3 py-2.5 text-center">تكلفة الوحدة</th>
                      <th className="px-3 py-2.5 text-center">الإجمالي</th>
                      <th className="px-3 py-2.5 text-center">حذف</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {purchaseDraftItems.map((item, idx) => (
                      <tr key={item.localId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="px-3 py-2 font-mono text-xs text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-2 font-bold text-slate-900 dark:text-white">
                          {item.productName}{" "}
                          <span className="font-mono text-xs font-normal text-slate-400">
                            ({item.sku})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center text-xs">
                          {item.unitMode === "box"
                            ? `صندوق (${item.rawQty} × ${item.unitsPerBox})`
                            : "قطعة"}
                        </td>
                        <td dir="ltr" className="px-3 py-2 text-center font-mono font-bold">
                          {item.effectiveQty}
                        </td>
                        <td dir="ltr" className="px-3 py-2 text-center font-mono">
                          {item.effectiveUnitCost.toFixed(2)}
                        </td>
                        <td dir="ltr" className="px-3 py-2 text-center font-mono font-bold text-emerald-700 dark:text-emerald-400">
                          {item.lineTotal.toFixed(2)} د.ل
                        </td>
                        <td className="px-3 py-2 text-center">
                          <button
                            type="button"
                            onClick={() => handleRemovePurchaseDraftItem(item.localId)}
                            className="inline-flex items-center gap-1 rounded-lg bg-rose-50 px-2 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>إزالة</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* جدول عرض فواتير الشراء */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 dark:text-white">
                قائمة فواتير الشراء ({purchaseInvoicesList.length})
              </h3>
            </div>
            {purchaseInvoicesList.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                لا توجد فواتير شراء مسجلة بعد.
              </div>
            ) : (
              <table className="w-full min-w-[960px] border-collapse text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                    <th className="whitespace-nowrap px-3 py-3">رقم الفاتورة</th>
                    <th className="whitespace-nowrap px-3 py-3">المورد</th>
                    <th className="whitespace-nowrap px-3 py-3">المخزن</th>
                    <th className="px-3 py-3">الأصناف المورّدة</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">الإجمالي</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">المدفوع</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">المتبقي آجل</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">الحالة</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">التاريخ</th>
                    <th className="whitespace-nowrap px-3 py-3 text-center">طباعة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purchaseInvoicesList.map((inv) => {
                    const statusLabel =
                      inv.status === "paid"
                        ? "مدفوعة"
                        : inv.status === "partial"
                        ? "مدفوعة جزئياً"
                        : inv.status === "credit"
                        ? "آجل"
                        : inv.status;
                    const statusCls =
                      inv.status === "paid"
                        ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                        : inv.status === "partial"
                        ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                        : "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300";

                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td
                          dir="ltr"
                          className="whitespace-nowrap px-3 py-3 text-right font-mono text-xs font-bold text-slate-900 dark:text-white"
                        >
                          {inv.invoiceNumber}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                          {inv.supplierName}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-slate-700 dark:text-slate-300">
                          {inv.warehouseName}
                        </td>
                        <td className="min-w-[160px] max-w-xs px-3 py-3 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {inv.itemsSummary}
                        </td>
                        <td
                          dir="ltr"
                          className="whitespace-nowrap px-3 py-3 text-center font-mono font-bold text-slate-900 dark:text-white"
                        >
                          {inv.totalAmount}
                        </td>
                        <td
                          dir="ltr"
                          className="whitespace-nowrap px-3 py-3 text-center font-mono font-semibold text-emerald-700 dark:text-emerald-400"
                        >
                          {inv.paidAmount}
                        </td>
                        <td
                          dir="ltr"
                          className="whitespace-nowrap px-3 py-3 text-center font-mono font-semibold text-purple-700 dark:text-purple-400"
                        >
                          {inv.remainingAmount}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-center">
                          <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${statusCls}`}>
                            {statusLabel}
                          </span>
                        </td>
                        <td
                          dir="ltr"
                          className="whitespace-nowrap px-3 py-3 text-center font-mono text-xs text-slate-500 dark:text-slate-400"
                        >
                          {inv.createdAt.slice(0, 19).replace("T", " ")}
                        </td>
                        <td className="whitespace-nowrap px-3 py-3 text-center">
                          <button
                            type="button"
                            onClick={() => {
                              setPrintingPurchaseInvoice(inv);
                              setTimeout(() => window.print(), 120);
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-sky-700"
                          >
                            <Printer className="h-3.5 w-3.5" />
                            <span>طباعة</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>

          {/* قالب طباعة فاتورة شراء A4 */}
          {printingPurchaseInvoice &&
            typeof document !== "undefined" &&
            document.body &&
            createPortal(
              <div className="print-only a4-closing-report" dir="rtl">
                <div className="mb-6 flex items-start justify-between border-b-2 border-black pb-4">
                  <div>
                    <h1 className="text-3xl font-black text-black">
                      ترس للزيوت والفلاتر
                    </h1>
                    <p className="mt-1 text-sm font-bold text-gray-700">
                      Tars POS — نظام إدارة المبيعات والمخزون
                    </p>
                  </div>
                  <div className="text-left">
                    <div className="inline-block rounded-md border-2 border-black px-4 py-1.5 text-lg font-black text-black">
                      فاتورة مشتريات
                    </div>
                    <p className="mt-2 font-mono text-sm font-bold text-black">
                      رقم الفاتورة: {printingPurchaseInvoice.invoiceNumber}
                    </p>
                    <p className="mt-0.5 text-sm text-gray-800">
                      التاريخ:{" "}
                      {printingPurchaseInvoice.createdAt
                        .slice(0, 19)
                        .replace("T", " ")}
                    </p>
                  </div>
                </div>

                <div className="mb-6 grid grid-cols-2 gap-4 rounded-lg border border-black/50 bg-gray-50 p-4 text-sm">
                  <div>
                    <span className="font-bold text-gray-700">المورد: </span>
                    <span className="text-base font-extrabold text-black">
                      {printingPurchaseInvoice.supplierName}
                    </span>
                  </div>
                  <div className="text-left">
                    <span className="font-bold text-gray-700">المخزن المستلم: </span>
                    <span className="text-base font-extrabold text-black">
                      {printingPurchaseInvoice.warehouseName}
                    </span>
                  </div>
                </div>

                <div className="mb-6">
                  <h3 className="mb-2 text-sm font-black text-black">
                    تفاصيل الأصناف المورّدة ({printingPurchaseInvoice.items?.length ?? 0})
                  </h3>
                  {printingPurchaseInvoice.items &&
                  printingPurchaseInvoice.items.length > 0 ? (
                    <table className="w-full border-collapse border border-black text-right text-sm">
                      <thead>
                        <tr className="bg-slate-100 text-black">
                          <th className="w-12 border border-black px-2.5 py-2 text-center font-extrabold">
                            م
                          </th>
                          <th className="border border-black px-3 py-2 font-extrabold">
                            الصنف
                          </th>
                          <th className="w-28 border border-black px-2.5 py-2 text-center font-extrabold">
                            الكمية
                          </th>
                          <th className="w-32 border border-black px-2.5 py-2 text-center font-extrabold">
                            تكلفة الوحدة
                          </th>
                          <th className="w-36 border border-black px-2.5 py-2 text-left font-extrabold">
                            الإجمالي
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {printingPurchaseInvoice.items.map((item, idx) => (
                          <tr key={idx}>
                            <td className="border border-black px-2.5 py-2 text-center font-mono">
                              {idx + 1}
                            </td>
                            <td className="border border-black px-3 py-2 font-bold text-black">
                              {item.productName}
                              {item.sku ? (
                                <span className="mr-1.5 font-mono text-xs font-normal text-gray-600">
                                  ({item.sku})
                                </span>
                              ) : null}
                            </td>
                            <td
                              dir="ltr"
                              className="border border-black px-2.5 py-2 text-center font-mono"
                            >
                              {item.quantity}
                            </td>
                            <td
                              dir="ltr"
                              className="border border-black px-2.5 py-2 text-center font-mono"
                            >
                              {item.unitCost} د.ل
                            </td>
                            <td
                              dir="ltr"
                              className="border border-black px-2.5 py-2 text-left font-mono font-bold"
                            >
                              {item.lineTotal} د.ل
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ) : (
                    <div className="rounded-lg border border-black p-4">
                      <p className="text-sm font-semibold leading-relaxed text-black">
                        {printingPurchaseInvoice.itemsSummary}
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-4 rounded-lg border-2 border-black p-4 text-sm">
                  <div>
                    <span className="block text-xs font-bold text-gray-600">
                      إجمالي الفاتورة
                    </span>
                    <span dir="ltr" className="font-mono text-lg font-black text-black">
                      {printingPurchaseInvoice.totalAmount} د.ل
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-bold text-gray-600">
                      المدفوع للمورد
                    </span>
                    <span dir="ltr" className="font-mono text-lg font-black text-black">
                      {printingPurchaseInvoice.paidAmount} د.ل
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-bold text-gray-600">
                      المتبقي آجل
                    </span>
                    <span dir="ltr" className="font-mono text-lg font-black text-black">
                      {printingPurchaseInvoice.remainingAmount} د.ل
                    </span>
                  </div>
                </div>

                <div className="mt-12 grid grid-cols-2 gap-8 pt-6 text-center text-sm text-gray-800">
                  <div>
                    <p className="font-bold">توقيع أمين المخزن / المستلم</p>
                    <div className="mx-auto mt-8 w-48 border-b border-black" />
                  </div>
                  <div>
                    <p className="font-bold">توقيع المورد / المندوب</p>
                    <div className="mx-auto mt-8 w-48 border-b border-black" />
                  </div>
                </div>

                <p className="mt-10 border-t border-dashed border-black pt-3 text-center text-sm font-semibold text-gray-800">
                  ترس للزيوت والفلاتر — مستند توريد ومشتريات معتمد
                </p>
              </div>,
              document.body
            )}
        </div>
      )}

      {/* 2b. قسم كشوفات فواتير الشراء الآجلة */}
      {subTab === "credit_statements" && (
        <div className="space-y-5">
          {/* بطاقات الملخص */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <p className="text-xs font-bold text-slate-500">إجمالي فواتير الشراء الآجلة</p>
              <p className="mt-1 font-mono text-xl font-black text-slate-900 dark:text-white">
                {creditStatements?.totalCreditAmount ?? "0.00"} د.ل
              </p>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 shadow-sm dark:border-emerald-900 dark:bg-emerald-950/30">
              <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">إجمالي المسدد للموردين</p>
              <p className="mt-1 font-mono text-xl font-black text-emerald-700 dark:text-emerald-300">
                {creditStatements?.totalPaidAmount ?? "0.00"} د.ل
              </p>
            </div>
            <div className="rounded-2xl border border-purple-200 bg-purple-50/70 p-4 shadow-sm dark:border-purple-900 dark:bg-purple-950/30">
              <p className="text-xs font-bold text-purple-700 dark:text-purple-300">المتبقي المستحق</p>
              <p className="mt-1 font-mono text-xl font-black text-purple-700 dark:text-purple-300">
                {creditStatements?.totalRemainingAmount ?? "0.00"} د.ل
              </p>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 shadow-sm dark:border-amber-900 dark:bg-amber-950/30">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300">عدد الفواتير</p>
              <p className="mt-1 font-mono text-xl font-black text-amber-700 dark:text-amber-300">
                {creditStatements?.invoicesCount ?? 0}
              </p>
            </div>
          </div>

          {/* الفلاتر وزر الطباعة */}
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm md:grid-cols-5 dark:border-slate-800 dark:bg-slate-900">
            <select
              value={creditFilterSupplierId}
              onChange={(e) =>
                setCreditFilterSupplierId(e.target.value === "all" ? "all" : Number(e.target.value))
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="all">كل الموردين</option>
              {suppliersList.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={creditFilterStatus}
              onChange={(e) =>
                setCreditFilterStatus(e.target.value as "all" | "unpaid" | "partial" | "paid")
              }
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="all">كل حالات السداد</option>
              <option value="unpaid">غير مسددة</option>
              <option value="partial">مسددة جزئياً</option>
              <option value="paid">مسددة بالكامل</option>
            </select>
            <input
              type="date"
              value={creditDateFrom}
              onChange={(e) => setCreditDateFrom(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <input
              type="date"
              value={creditDateTo}
              onChange={(e) => setCreditDateTo(e.target.value)}
              className="rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-sm font-bold text-white hover:bg-sky-700"
            >
              <Printer className="h-4 w-4" />
              <span>طباعة الكشف</span>
            </button>
          </div>

          {/* ملخص حسابات الموردين */}
          {creditStatements && creditStatements.suppliersSummary.length > 0 && (
            <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
              <h3 className="mb-3 text-base font-extrabold">ملخص المديونية حسب المورد</h3>
              <table className="w-full text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="py-2">المورد</th>
                    <th className="py-2 text-center">عدد الفواتير</th>
                    <th className="py-2 text-center">إجمالي الآجل</th>
                    <th className="py-2 text-center">المسدد</th>
                    <th className="py-2 text-center">المتبقي</th>
                    <th className="py-2 text-center">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {creditStatements.suppliersSummary.map((sup, idx) => (
                    <tr key={`${sup.supplierId ?? "g"}-${idx}`}>
                      <td className="py-2.5 font-bold">{sup.supplierName}</td>
                      <td className="py-2.5 text-center font-mono">{sup.invoicesCount}</td>
                      <td className="py-2.5 text-center font-mono">{sup.totalAmount} د.ل</td>
                      <td className="py-2.5 text-center font-mono text-emerald-700 dark:text-emerald-400">
                        {sup.paidAmount} د.ل
                      </td>
                      <td className="py-2.5 text-center font-mono font-bold text-purple-700 dark:text-purple-400">
                        {sup.remainingAmount} د.ل
                      </td>
                      <td className="py-2.5 text-center">
                        <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold dark:bg-slate-800">
                          {sup.paymentStatus === "paid"
                            ? "مسددة"
                            : sup.paymentStatus === "partial"
                            ? "جزئية"
                            : "غير مسددة"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* جدول فواتير الشراء الآجلة التفصيلي */}
          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <h3 className="mb-3 text-base font-extrabold">
              تفاصيل فواتير الشراء الآجلة ({creditStatements?.invoices.length ?? 0})
            </h3>
            {!creditStatements || creditStatements.invoices.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500">
                لا توجد فواتير شراء آجلة مطابقة للفلتر المحدد.
              </div>
            ) : (
              <table className="w-full min-w-[820px] text-right text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 dark:border-slate-800">
                    <th className="py-2">رقم الفاتورة</th>
                    <th className="py-2">التاريخ</th>
                    <th className="py-2">المورد</th>
                    <th className="py-2 text-center">الإجمالي</th>
                    <th className="py-2 text-center">المدفوع</th>
                    <th className="py-2 text-center">المتبقي</th>
                    <th className="py-2 text-center">الحالة</th>
                    <th className="py-2 text-center">إجراء</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {creditStatements.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="py-2.5 font-mono text-xs font-bold">{inv.invoiceNumber}</td>
                      <td className="py-2.5 font-mono text-xs text-slate-500">
                        {inv.createdAt.slice(0, 10)}
                      </td>
                      <td className="py-2.5 font-semibold">{inv.supplierName}</td>
                      <td className="py-2.5 text-center font-mono">{inv.totalAmount} د.ل</td>
                      <td className="py-2.5 text-center font-mono text-emerald-700 dark:text-emerald-400">
                        {inv.paidAmount} د.ل
                      </td>
                      <td className="py-2.5 text-center font-mono font-bold text-purple-700 dark:text-purple-400">
                        {inv.remainingAmount} د.ل
                      </td>
                      <td className="py-2.5 text-center">
                        <span
                          className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            inv.status === "paid"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300"
                              : inv.status === "partial"
                              ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                              : "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300"
                          }`}
                        >
                          {inv.status === "paid"
                            ? "مسددة"
                            : inv.status === "partial"
                            ? "جزئية"
                            : "غير مسددة"}
                        </span>
                      </td>
                      <td className="py-2.5 text-center">
                        {Number(inv.remainingAmount) > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setPayingInvoice(inv);
                              setPayAmount(inv.remainingAmount);
                              setPayMethod("cash");
                              setPayNotes("");
                            }}
                            className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-bold text-white hover:bg-emerald-700"
                          >
                            تسجيل سداد
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* قالب طباعة تقرير كشوفات الشراء الآجلة A4 */}
          {typeof document !== "undefined" &&
            document.body &&
            createPortal(
              <div className="print-only a4-closing-report" dir="rtl">
                <div className="border-b-2 border-black pb-3 text-center">
                  <h1 className="text-2xl font-black">ترس للزيوت والفلاتر — Tars POS</h1>
                  <h2 className="mt-1 text-base font-bold">
                    تقرير كشوفات فواتير الشراء الآجلة
                  </h2>
                  <p className="mt-1 text-xs">
                    تاريخ الطباعة: {new Date().toLocaleString("ar-EG")}
                    {creditDateFrom ? ` • من: ${creditDateFrom}` : ""}
                    {creditDateTo ? ` • إلى: ${creditDateTo}` : ""}
                  </p>
                </div>

                <div className="my-4 grid grid-cols-4 gap-3 rounded border border-black p-3 text-xs">
                  <div>
                    <span className="font-bold">إجمالي الآجل: </span>
                    <span dir="ltr" className="font-mono font-bold">
                      {creditStatements?.totalCreditAmount ?? "0.00"} د.ل
                    </span>
                  </div>
                  <div>
                    <span className="font-bold">إجمالي المسدد: </span>
                    <span dir="ltr" className="font-mono font-bold">
                      {creditStatements?.totalPaidAmount ?? "0.00"} د.ل
                    </span>
                  </div>
                  <div>
                    <span className="font-bold">المتبقي المستحق: </span>
                    <span dir="ltr" className="font-mono font-bold">
                      {creditStatements?.totalRemainingAmount ?? "0.00"} د.ل
                    </span>
                  </div>
                  <div>
                    <span className="font-bold">عدد الفواتير: </span>
                    <span dir="ltr" className="font-mono font-bold">
                      {creditStatements?.invoicesCount ?? 0}
                    </span>
                  </div>
                </div>

                {creditStatements && creditStatements.suppliersSummary.length > 0 && (
                  <div className="mb-5">
                    <h3 className="mb-2 text-sm font-black">ملخص المديونية حسب المورد</h3>
                    <table className="w-full border-collapse border border-black text-right text-xs">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-black p-2">المورد</th>
                          <th className="border border-black p-2 text-center">عدد الفواتير</th>
                          <th className="border border-black p-2 text-center">إجمالي الآجل</th>
                          <th className="border border-black p-2 text-center">المسدد</th>
                          <th className="border border-black p-2 text-center">المتبقي</th>
                          <th className="border border-black p-2 text-center">الحالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {creditStatements.suppliersSummary.map((sup, idx) => (
                          <tr key={`print-sup-${sup.supplierId ?? "g"}-${idx}`}>
                            <td className="border border-black p-2 font-bold">
                              {sup.supplierName}
                            </td>
                            <td className="border border-black p-2 text-center font-mono">
                              {sup.invoicesCount}
                            </td>
                            <td dir="ltr" className="border border-black p-2 text-center font-mono">
                              {sup.totalAmount} د.ل
                            </td>
                            <td dir="ltr" className="border border-black p-2 text-center font-mono">
                              {sup.paidAmount} د.ل
                            </td>
                            <td dir="ltr" className="border border-black p-2 text-center font-mono font-bold">
                              {sup.remainingAmount} د.ل
                            </td>
                            <td className="border border-black p-2 text-center font-bold">
                              {sup.paymentStatus === "paid"
                                ? "مسددة"
                                : sup.paymentStatus === "partial"
                                ? "جزئية"
                                : "غير مسددة"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div>
                  <h3 className="mb-2 text-sm font-black">
                    تفاصيل فواتير الشراء الآجلة ({creditStatements?.invoices.length ?? 0})
                  </h3>
                  {!creditStatements || creditStatements.invoices.length === 0 ? (
                    <p className="rounded border border-dashed border-black/50 p-3 text-center text-xs">
                      لا توجد فواتير شراء آجلة مطابقة للفلتر المحدد.
                    </p>
                  ) : (
                    <table className="w-full border-collapse border border-black text-right text-xs">
                      <thead>
                        <tr className="bg-slate-100">
                          <th className="border border-black p-2">رقم الفاتورة</th>
                          <th className="border border-black p-2 text-center">التاريخ</th>
                          <th className="border border-black p-2">المورد</th>
                          <th className="border border-black p-2 text-center">الإجمالي</th>
                          <th className="border border-black p-2 text-center">المدفوع</th>
                          <th className="border border-black p-2 text-center">المتبقي</th>
                          <th className="border border-black p-2 text-center">الحالة</th>
                        </tr>
                      </thead>
                      <tbody>
                        {creditStatements.invoices.map((inv) => (
                          <tr key={`print-inv-${inv.id}`}>
                            <td dir="ltr" className="border border-black p-1.5 text-right font-mono font-bold">
                              {inv.invoiceNumber}
                            </td>
                            <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                              {inv.createdAt.slice(0, 10)}
                            </td>
                            <td className="border border-black p-1.5 font-semibold">
                              {inv.supplierName}
                            </td>
                            <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                              {inv.totalAmount} د.ل
                            </td>
                            <td dir="ltr" className="border border-black p-1.5 text-center font-mono">
                              {inv.paidAmount} د.ل
                            </td>
                            <td dir="ltr" className="border border-black p-1.5 text-center font-mono font-bold">
                              {inv.remainingAmount} د.ل
                            </td>
                            <td className="border border-black p-1.5 text-center font-bold">
                              {inv.status === "paid"
                                ? "مسددة"
                                : inv.status === "partial"
                                ? "جزئية"
                                : "غير مسددة"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>

                <div className="mt-10 grid grid-cols-2 gap-8 text-center text-sm">
                  <div>
                    <p className="font-bold">توقيع المحاسب / المراجع</p>
                    <p className="mt-8 border-t border-black pt-1">الاسم والتوقيع</p>
                  </div>
                  <div>
                    <p className="font-bold">اعتماد الإدارة</p>
                    <p className="mt-8 border-t border-black pt-1">الاسم والتوقيع</p>
                  </div>
                </div>
              </div>,
              document.body
            )}
        </div>
      )}

      {/* نافذة تسجيل سداد فاتورة شراء آجلة */}
      {payingInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!service?.payPurchaseInvoice) return;
              setBusy(true);
              setErrorMsg(null);
              try {
                await service.payPurchaseInvoice({
                  purchaseInvoiceId: payingInvoice.id,
                  amount: Number.parseFloat(payAmount) || 0,
                  paymentMethod: payMethod,
                  notes: payNotes || undefined,
                });
                setPayingInvoice(null);
                await loadCreditStatements();
                await reloadData();
                setStatusMsg("تم تسجيل دفعة السداد للمورد وتحديث الخزينة بنجاح.");
              } catch (err) {
                setErrorMsg(err instanceof Error ? err.message : String(err));
              } finally {
                setBusy(false);
              }
            }}
            className="w-full max-w-md space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <h3 className="text-lg font-extrabold">
              سداد فاتورة شراء: {payingInvoice.invoiceNumber}
            </h3>
            <p className="text-xs text-slate-500">
              المورد: <strong>{payingInvoice.supplierName}</strong> • المتبقي:{" "}
              <strong className="font-mono text-purple-700">{payingInvoice.remainingAmount} د.ل</strong>
            </p>
            <input
              type="number"
              step="0.01"
              min="0.01"
              max={payingInvoice.remainingAmount}
              required
              value={payAmount}
              onChange={(e) => setPayAmount(e.target.value)}
              placeholder="مبلغ السداد"
              className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as "cash" | "bank_transfer")}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            >
              <option value="cash">كاش (من خزينة الكاش)</option>
              <option value="bank_transfer">تحويل بنكي (من حساب البنك)</option>
            </select>
            <input
              placeholder="ملاحظات السداد (اختياري)"
              value={payNotes}
              onChange={(e) => setPayNotes(e.target.value)}
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPayingInvoice(null)}
                className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-bold dark:border-slate-700"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700"
              >
                {busy ? "جاري السداد..." : "تأكيد السداد"}
              </button>
            </div>
          </form>
        </div>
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

      {/* نافذة تعديل بيانات الصنف (Edit Modal) */}
      {editModalProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveEditModal}
            className="w-full max-w-2xl space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-lg font-extrabold text-slate-900 dark:text-white">
                تعديل بيانات الصنف: {editModalProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setEditModalProduct(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">رمز الصنف (SKU) *</span>
                <input
                  required
                  value={editSku}
                  onChange={(e) => setEditSku(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">الباركود (Barcode)</span>
                <input
                  value={editBarcode}
                  onChange={(e) => setEditBarcode(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold sm:col-span-2">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">اسم الصنف *</span>
                <input
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">النوع</span>
                <select
                  value={editType}
                  onChange={(e) =>
                    setEditType(
                      e.target.value as "spare_part" | "oil" | "accessory" | "service"
                    )
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                >
                  <option value="oil">زيت محرك / سوائل</option>
                  <option value="spare_part">فلتر (زيت / هواء / وقود / مكيف)</option>
                  <option value="accessory">إضافات ومواد صيانة</option>
                  <option value="service">خدمة تغيير زيت / مصنعية</option>
                </select>
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">
                  {editType === "oil" ? "درجة اللزوجة" : "رقم القطعة OEM"}
                </span>
                <input
                  value={editType === "oil" ? editViscosity : editOem}
                  onChange={(e) =>
                    editType === "oil"
                      ? setEditViscosity(e.target.value)
                      : setEditOem(e.target.value)
                  }
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">سعر الشراء / التكلفة</span>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={editCost}
                  onChange={(e) => setEditCost(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">سعر البيع</span>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={editSell}
                  onChange={(e) => setEditSell(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">الكمية بالمخزن الرئيسي</span>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={editStockQty}
                  onChange={(e) => setEditStockQty(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">الحد الأدنى للتنبيه</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editMinStock}
                  onChange={(e) => setEditMinStock(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">عدد القطع في الصندوق</span>
                <input
                  type="number"
                  step="1"
                  min="1"
                  value={editUnitsPerBox}
                  onChange={(e) => setEditUnitsPerBox(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block text-slate-600 dark:text-slate-300">سعر بيع الصندوق (اختياري)</span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={editBoxPrice}
                  onChange={(e) => setEditBoxPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setEditModalProduct(null)}
                className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>{busy ? "جاري الحفظ..." : "حفظ التعديلات"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* نافذة تأكيد الأرشفة / الحذف الآمن */}
      {deleteConfirmProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl dark:border-rose-900 dark:bg-slate-900">
            <div className="flex items-center gap-3 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="h-7 w-7 shrink-0" />
              <h3 className="text-lg font-extrabold">
                تأكيد حذف الصنف: {deleteConfirmProduct.name}
              </h3>
            </div>
            <p className="rounded-xl bg-rose-50 p-3.5 text-sm font-semibold leading-relaxed text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              سيتم إخفاء الصنف من المخزون ونقطة البيع، مع بقاء سجلاته كاملة في التقارير والفواتير السابقة.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteConfirmProduct(null)}
                className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-bold text-slate-700 dark:border-slate-700 dark:text-slate-200"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleConfirmDeleteProduct}
                className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? "جاري الحذف..." : "تأكيد الإخفاء والأرشفة"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default InventoryWorkspacePage;
