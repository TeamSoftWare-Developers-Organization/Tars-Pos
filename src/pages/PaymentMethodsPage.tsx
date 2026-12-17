import React, { useState } from "react";
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  Landmark,
  Plus,
  Power,
  Wallet,
} from "lucide-react";

export type PaymentMethodType =
  | "cash"
  | "bank_transfer"
  | "card"
  | "wallet";

export interface PaymentMethodItem {
  id: number;
  name: string;
  type: PaymentMethodType;
  treasuryName: string;
  requiresReference: boolean;
  isActive: boolean;
}

const INITIAL_PAYMENT_METHODS: PaymentMethodItem[] = [
  {
    id: 1,
    name: "نقدي (كاش)",
    type: "cash",
    treasuryName: "خزينة الكاش الرئيسية",
    requiresReference: false,
    isActive: true,
  },
  {
    id: 2,
    name: "تحويل بنكي",
    type: "bank_transfer",
    treasuryName: "حساب البنك / التحويلات",
    requiresReference: true,
    isActive: true,
  },
  {
    id: 3,
    name: "بطاقة مصرفية (POS)",
    type: "card",
    treasuryName: "حساب البنك / التحويلات",
    requiresReference: true,
    isActive: true,
  },
];

export function PaymentMethodsPage() {
  const [methods, setMethods] = useState<PaymentMethodItem[]>(
    INITIAL_PAYMENT_METHODS
  );
  const [name, setName] = useState("");
  const [type, setType] = useState<PaymentMethodType>("bank_transfer");
  const [treasuryName, setTreasuryName] = useState("حساب البنك / التحويلات");
  const [requiresReference, setRequiresReference] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const nextId = Math.max(0, ...methods.map((m) => m.id)) + 1;
    setMethods((prev) => [
      ...prev,
      {
        id: nextId,
        name: name.trim(),
        type,
        treasuryName:
          type === "cash" ? "خزينة الكاش الرئيسية" : treasuryName.trim(),
        requiresReference: type === "cash" ? false : requiresReference,
        isActive: true,
      },
    ]);
    setName("");
    setNotice("تمت إضافة طريقة الدفع الجديدة بنجاح.");
  };

  const toggleActive = (id: number) => {
    setMethods((prev) =>
      prev.map((m) => (m.id === id ? { ...m, isActive: !m.isActive } : m))
    );
  };

  const renderIcon = (t: PaymentMethodType) => {
    if (t === "cash") return <Banknote className="h-5 w-5 text-emerald-600" />;
    if (t === "bank_transfer")
      return <Landmark className="h-5 w-5 text-blue-600" />;
    if (t === "card")
      return <CreditCard className="h-5 w-5 text-amber-600" />;
    return <Wallet className="h-5 w-5 text-purple-600" />;
  };

  return (
    <div dir="rtl" className="space-y-6">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-lg font-extrabold text-slate-900 dark:text-white">
          إدارة طرق الدفع والخزائن المرتبطة
        </h2>
        <p className="mt-1 text-xs text-slate-500">
          فصل تلقائي بين الكاش (صندوق الدرج) والتحويلات والبطاقات لضمان دقة
          إغلاق اليومية.
        </p>

        {notice && (
          <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-bold text-emerald-800">
            <CheckCircle2 className="h-4 w-4" />
            <span>{notice}</span>
          </div>
        )}

        <form
          onSubmit={handleAdd}
          className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-4"
        >
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="اسم طريقة الدفع (مثال: تحويل مصرف الجمهورية)"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <select
            value={type}
            onChange={(e) => {
              const v = e.target.value as PaymentMethodType;
              setType(v);
              if (v === "cash") {
                setTreasuryName("خزينة الكاش الرئيسية");
                setRequiresReference(false);
              } else {
                setTreasuryName("حساب البنك / التحويلات");
                setRequiresReference(true);
              }
            }}
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="cash">نقدي (كاش)</option>
            <option value="bank_transfer">تحويل بنكي</option>
            <option value="card">بطاقة مصرفية</option>
            <option value="wallet">محفظة إلكترونية</option>
          </select>
          <input
            type="text"
            value={treasuryName}
            onChange={(e) => setTreasuryName(e.target.value)}
            placeholder="الخزينة / الحساب المرتبط"
            className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-800"
          />
          <button
            type="submit"
            className="flex items-center justify-center gap-2 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-amber-700"
          >
            <Plus className="h-4 w-4" />
            <span>إضافة طريقة دفع</span>
          </button>
        </form>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {methods.map((m) => (
          <div
            key={m.id}
            className={`rounded-2xl border p-5 shadow-sm transition ${
              m.isActive
                ? "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                : "border-slate-200 bg-slate-50 opacity-60 dark:border-slate-800 dark:bg-slate-950"
            }`}
          >
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="rounded-xl bg-slate-100 p-2.5 dark:bg-slate-800">
                  {renderIcon(m.type)}
                </div>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {m.name}
                  </h3>
                  <p className="text-xs text-slate-500">{m.treasuryName}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => toggleActive(m.id)}
                className={`rounded-lg p-1.5 text-xs font-bold ${
                  m.isActive
                    ? "bg-emerald-100 text-emerald-700"
                    : "bg-slate-200 text-slate-600"
                }`}
                title={m.isActive ? "تعطيل" : "تفعيل"}
              >
                <Power className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-4 flex items-center justify-between text-xs">
              <span className="rounded-md bg-slate-100 px-2 py-0.5 font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                {m.requiresReference
                  ? "يتطلب رقم مرجع"
                  : "بدون رقم مرجع (كاش)"}
              </span>
              <span
                className={`font-bold ${
                  m.isActive ? "text-emerald-600" : "text-slate-400"
                }`}
              >
                {m.isActive ? "مفعّلة" : "معطّلة"}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
