import React, { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Droplets, PackagePlus, Wrench } from "lucide-react";
import type { CreateProductWithInitialStockInput } from "../services/product-init.service";

export interface CategoryOption {
  id: number;
  name: string;
}

export interface WarehouseOption {
  id: number;
  name: string;
}

interface AddProductPageProps {
  categories?: CategoryOption[];
  warehouses?: WarehouseOption[];
  targetMarginPercent?: number;
  onCreateProduct?: (input: CreateProductWithInitialStockInput) => Promise<void>;
}

export function AddProductPage({
  categories = [],
  warehouses = [{ id: 1, name: "المخزن الرئيسي" }],
  targetMarginPercent = 30,
  onCreateProduct,
}: AddProductPageProps) {
  const [isOil, setIsOil] = useState(false);
  const [sku, setSku] = useState("");
  const [name, setName] = useState("");
  const [oemNumber, setOemNumber] = useState("");
  const [viscosityGrade, setViscosityGrade] = useState("");
  const [categoryId, setCategoryId] = useState<number | "">("");
  const [unit, setUnit] = useState("piece");
  const [costPrice, setCostPrice] = useState("0.00");
  const [sellingPrice, setSellingPrice] = useState("0.00");
  const [minStockLevel, setMinStockLevel] = useState("5.00");
  const [warehouseId, setWarehouseId] = useState<number>(warehouses[0]?.id ?? 1);
  const [initialQuantity, setInitialQuantity] = useState("0.000");
  const [shelfLocation, setShelfLocation] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const marginPreview = useMemo(() => {
    const cost = Number.parseFloat(costPrice) || 0;
    const sell = Number.parseFloat(sellingPrice) || 0;
    if (cost <= 0) return null;
    return ((sell - cost) / cost) * 100;
  }, [costPrice, sellingPrice]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setStatusMsg(null);
    setErrorMsg(null);

    try {
      const payload: CreateProductWithInitialStockInput = {
        sku,
        name,
        isOil,
        oemNumber: isOil ? null : oemNumber || null,
        viscosityGrade: isOil ? viscosityGrade || null : null,
        categoryId: categoryId ? Number(categoryId) : null,
        unit,
        costPrice,
        sellingPrice,
        minStockLevel,
        warehouseId,
        initialQuantity,
        shelfLocation: shelfLocation || null,
      };

      if (onCreateProduct) {
        await onCreateProduct(payload);
      }

      setStatusMsg(
        `تم تسجيل الصنف "${name}" (${sku}) وتهيئة رصيده الافتتاحي (${initialQuantity}) بنجاح.`
      );
      setSku("");
      setName("");
      setOemNumber("");
      setViscosityGrade("");
      setInitialQuantity("0.000");
      setShelfLocation("");
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 text-white shadow">
            <PackagePlus className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
              إضافة صنف جديد وتهيئة رصيده الافتتاحي
            </h2>
            <p className="text-xs text-slate-500">
              يدعم قطع الغيار (OEM) والزيوت (اللزوجة واللتر الكسري) مع مراقبة هامش {targetMarginPercent}%.
            </p>
          </div>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => {
              setIsOil(false);
              setUnit("piece");
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold ${
              !isOil
                ? "bg-amber-600 text-white"
                : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <Wrench className="h-4 w-4" />
            <span>قطعة غيار</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setIsOil(true);
              setUnit("liter");
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold ${
              isOil
                ? "bg-blue-600 text-white"
                : "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300"
            }`}
          >
            <Droplets className="h-4 w-4" />
            <span>زيت / سوائل</span>
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="flex items-center gap-2 rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800">
          {errorMsg}
        </div>
      )}

      {marginPreview !== null && marginPreview < targetMarginPercent && (
        <div className="flex items-center gap-2 rounded-2xl border border-amber-300 bg-amber-50 p-3 text-xs font-bold text-amber-900">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
          <span>
            تنبيه قاعدة {targetMarginPercent}%: هامش الربح الحالي ({marginPreview.toFixed(2)}%) أقل من المستهدف.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm md:grid-cols-3 dark:border-slate-800 dark:bg-slate-900">
        <label className="block text-xs font-bold">
          <span>رمز الصنف (SKU) *</span>
          <input
            required
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            placeholder={isOil ? "OIL-5W30-4L" : "SP-FLT-001"}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold md:col-span-2">
          <span>اسم الصنف *</span>
          <input
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={isOil ? "زيت محرك تخليقي 5W-30" : "فلتر زيت أصلي تويوتا"}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        {isOil ? (
          <label className="block text-xs font-bold">
            <span>درجة اللزوجة</span>
            <input
              value={viscosityGrade}
              onChange={(e) => setViscosityGrade(e.target.value)}
              placeholder="5W-30 / 10W-40"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        ) : (
          <label className="block text-xs font-bold">
            <span>رقم القطعة الأصلي (OEM)</span>
            <input
              value={oemNumber}
              onChange={(e) => setOemNumber(e.target.value)}
              placeholder="90915-YZZD2"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
            />
          </label>
        )}

        <label className="block text-xs font-bold">
          <span>التصنيف</span>
          <select
            value={categoryId}
            onChange={(e) =>
              setCategoryId(e.target.value ? Number(e.target.value) : "")
            }
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            <option value="">بدون تصنيف</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-bold">
          <span>الوحدة</span>
          <input
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold">
          <span>سعر التكلفة *</span>
          <input
            type="number"
            step="0.01"
            required
            value={costPrice}
            onChange={(e) => setCostPrice(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold">
          <span>سعر البيع *</span>
          <input
            type="number"
            step="0.01"
            required
            value={sellingPrice}
            onChange={(e) => setSellingPrice(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm font-bold dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold">
          <span>حد التنبيه الأدنى (minStockAlert)</span>
          <input
            type="number"
            step="0.01"
            value={minStockLevel}
            onChange={(e) => setMinStockLevel(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold">
          <span>المخزن للرصيد الافتتاحي</span>
          <select
            value={warehouseId}
            onChange={(e) => setWarehouseId(Number(e.target.value))}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          >
            {warehouses.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-xs font-bold">
          <span>الرصيد الافتتاحي</span>
          <input
            type="number"
            step="0.001"
            value={initialQuantity}
            onChange={(e) => setInitialQuantity(e.target.value)}
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>

        <label className="block text-xs font-bold">
          <span>موقع الرف (اختياري)</span>
          <input
            value={shelfLocation}
            onChange={(e) => setShelfLocation(e.target.value)}
            placeholder="A-12"
            className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm dark:border-slate-700 dark:bg-slate-950"
          />
        </label>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-xl bg-amber-600 px-6 py-3 text-sm font-extrabold text-white shadow hover:bg-amber-700 disabled:opacity-60"
        >
          {submitting ? "جاري الحفظ..." : "حفظ الصنف وتهيئة الرصيد الافتتاحي"}
        </button>
      </div>
    </form>
  );
}

export default AddProductPage;
