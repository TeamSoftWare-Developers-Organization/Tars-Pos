import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
import type {
  CustomerDebtDto,
  CustomerStatementEntryDto,
} from "../tauri-types";
import {
  archiveCustomer,
  createCustomer,
  getCustomerStatement,
  updateCustomer,
} from "../services/tauriApi";
import { formatCurrency } from "../utils/currency";

interface CustomersDirectoryScreenProps {
  customers: CustomerDebtDto[];
  onRefreshData: () => Promise<void>;
}

export const CustomersDirectoryScreen: React.FC<
  CustomersDirectoryScreenProps
> = ({ customers, onRefreshData }) => {
  const [search, setSearch] = useState("");
  const [selectedStatementCustomer, setSelectedStatementCustomer] =
    useState<CustomerDebtDto | null>(null);
  const [statement, setStatement] = useState<CustomerStatementEntryDto[]>([]);
  const [loadingStatement, setLoadingStatement] = useState(false);

  const [modalMode, setModalMode] = useState<"create" | "edit" | null>(null);
  const [editingCustomer, setEditingCustomer] =
    useState<CustomerDebtDto | null>(null);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [address, setAddress] = useState("");
  const [vehicleInfo, setVehicleInfo] = useState("");
  const [creditLimit, setCreditLimit] = useState("0.000");
  const [notes, setNotes] = useState("");

  const [archiveTarget, setArchiveTarget] = useState<CustomerDebtDto | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.phone && c.phone.toLowerCase().includes(q)) ||
        (c.address && c.address.toLowerCase().includes(q))
    );
  }, [customers, search]);

  const openCreateModal = () => {
    setModalMode("create");
    setEditingCustomer(null);
    setName("");
    setPhone("");
    setAddress("");
    setVehicleInfo("");
    setCreditLimit("0.000");
    setNotes("");
    setError(null);
  };

  const openEditModal = (c: CustomerDebtDto) => {
    setModalMode("edit");
    setEditingCustomer(c);
    setName(c.name);
    setPhone(c.phone ?? "");
    setAddress(c.address ?? "");
    setVehicleInfo(c.vehicleInfo ?? "");
    setCreditLimit(c.creditLimit);
    setNotes(c.notes ?? "");
    setError(null);
  };

  const handleSaveCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      if (modalMode === "create") {
        await createCustomer({
          name,
          phone: phone || null,
          address: address || null,
          vehicleInfo: vehicleInfo || null,
          creditLimit,
          notes: notes || null,
        });
        setSuccessMsg(`تمت إضافة العميل "${name}" بنجاح.`);
      } else if (modalMode === "edit" && editingCustomer) {
        await updateCustomer({
          id: editingCustomer.id,
          name,
          phone: phone || null,
          address: address || null,
          vehicleInfo: vehicleInfo || null,
          creditLimit,
          notes: notes || null,
        });
        setSuccessMsg(`تم تعديل بيانات العميل "${name}" بنجاح.`);
      }
      setModalMode(null);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleArchiveCustomer = async () => {
    if (!archiveTarget) return;
    setBusy(true);
    setError(null);
    setSuccessMsg(null);
    try {
      await archiveCustomer(archiveTarget.id);
      setSuccessMsg(
        `تم أرشفة وتعطيل العميل "${archiveTarget.name}" مع بقاء فواتيره وسنداته في التقارير.`
      );
      setArchiveTarget(null);
      await onRefreshData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleViewStatement = async (c: CustomerDebtDto) => {
    setSelectedStatementCustomer(c);
    setLoadingStatement(true);
    try {
      const rows = await getCustomerStatement(c.id);
      setStatement(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStatement(false);
    }
  };

  return (
    <div className="space-y-5" dir="rtl">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-400">
            <Users className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
              دليل العملاء ({customers.length})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              إدارة بيانات العملاء، حدود الائتمان، العناوين، وسجل الفواتير والديون
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="flex items-center gap-2 rounded-xl bg-amber-600 px-5 py-3 text-sm font-bold text-white shadow hover:bg-amber-700"
        >
          <Plus className="h-4 w-4" />
          <span>إضافة عميل جديد</span>
        </button>
      </div>

      {successMsg && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3.5 text-sm font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <CheckCircle2 className="h-5 w-5 shrink-0" />
          <span>{successMsg}</span>
        </div>
      )}

      {error && !modalMode && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-300 bg-rose-50 p-3.5 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          <AlertCircle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="relative">
        <Search className="absolute right-4 top-3.5 h-5 w-5 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="ابحث باسم العميل، رقم الهاتف، أو العنوان..."
          className="w-full rounded-2xl border border-slate-200 bg-white py-3 pr-12 pl-4 text-sm shadow-sm focus:border-amber-500 focus:outline-none dark:border-slate-800 dark:bg-slate-900 dark:text-white"
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
          <div className="overflow-x-auto">
            <table className="w-full text-right text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-600 dark:border-slate-800 dark:bg-slate-800/60 dark:text-slate-300">
                <tr>
                  <th className="px-4 py-3">الاسم</th>
                  <th className="px-4 py-3">الهاتف</th>
                  <th className="px-4 py-3">العنوان</th>
                  <th className="px-4 py-3">الرصيد / الدين</th>
                  <th className="px-4 py-3">حد الائتمان</th>
                  <th className="px-4 py-3 text-center">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredCustomers.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-400">
                      لا يوجد عملاء مطابقون للبحث.
                    </td>
                  </tr>
                ) : (
                  filteredCustomers.map((c) => (
                    <tr
                      key={c.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      <td className="px-4 py-3 font-bold text-slate-900 dark:text-white">
                        {c.name}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs">
                        {c.phone || "-"}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600 dark:text-slate-400">
                        {c.address || "-"}
                      </td>
                      <td className="px-4 py-3 font-bold text-rose-600 dark:text-rose-400">
                        {formatCurrency(c.currentDebt)}
                      </td>
                      <td className="px-4 py-3 font-semibold text-slate-700 dark:text-slate-300">
                        {formatCurrency(c.creditLimit)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleViewStatement(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 text-xs font-bold hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
                          >
                            <FileText className="h-3.5 w-3.5" />
                            <span>السجل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1 text-xs font-bold text-sky-700 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950/40 dark:text-sky-300"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            <span>تعديل</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setArchiveTarget(c)}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>أرشفة</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Customer Statement / Invoices Panel */}
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
          <h3 className="border-b border-slate-200 pb-3 text-base font-bold dark:border-slate-800">
            {selectedStatementCustomer
              ? `سجل فواتير وديون: ${selectedStatementCustomer.name}`
              : "سجل فواتير وديون العميل"}
          </h3>
          {!selectedStatementCustomer ? (
            <p className="py-10 text-center text-sm text-slate-400">
              اضغط على "السجل" بجانب أي عميل لعرض فواتيره وسندات القبض الخاصة به
            </p>
          ) : loadingStatement ? (
            <p className="py-10 text-center text-sm text-slate-400">
              جاري تحميل السجل...
            </p>
          ) : statement.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              لا توجد حركات مسجلة لهذا العميل.
            </p>
          ) : (
            <div className="mt-3 max-h-[420px] space-y-2 overflow-y-auto">
              {statement.map((entry, idx) => (
                <div
                  key={`${entry.referenceNumber}-${idx}`}
                  className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs dark:border-slate-800 dark:bg-slate-800/60"
                >
                  <div>
                    <p className="font-bold">
                      {entry.entryType === "invoice"
                        ? "فاتورة آجلة"
                        : "سند قبض"}{" "}
                      ({entry.referenceNumber})
                    </p>
                    <p className="text-slate-500">
                      {new Date(entry.createdAt).toLocaleString("ar-LY")}
                    </p>
                  </div>
                  <div className="font-bold">
                    {Number(entry.debit) > 0 && (
                      <span className="text-rose-600">
                        +{formatCurrency(entry.debit)} مدين
                      </span>
                    )}
                    {Number(entry.credit) > 0 && (
                      <span className="text-emerald-600">
                        -{formatCurrency(entry.credit)} سداد
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Customer Modal */}
      {modalMode && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveCustomer}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-2xl dark:border-slate-700 dark:bg-slate-900"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
              <h3 className="text-lg font-extrabold">
                {modalMode === "create"
                  ? "إضافة عميل جديد"
                  : `تعديل بيانات العميل: ${editingCustomer?.name}`}
              </h3>
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {error && (
              <div className="rounded-xl bg-rose-50 p-3 text-xs font-semibold text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block text-xs font-bold sm:col-span-2">
                <span className="mb-1 block">اسم العميل *</span>
                <input
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block">رقم الهاتف</span>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold">
                <span className="mb-1 block">حد الائتمان المسموح (د.ل)</span>
                <input
                  type="number"
                  step="0.001"
                  min="0"
                  value={creditLimit}
                  onChange={(e) => setCreditLimit(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 font-mono text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold sm:col-span-2">
                <span className="mb-1 block">العنوان</span>
                <input
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold sm:col-span-2">
                <span className="mb-1 block">السيارة / المركبة (اختياري)</span>
                <input
                  value={vehicleInfo}
                  onChange={(e) => setVehicleInfo(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
              <label className="block text-xs font-bold sm:col-span-2">
                <span className="mb-1 block">ملاحظات</span>
                <input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm dark:border-slate-700 dark:bg-slate-950"
                />
              </label>
            </div>

            <div className="flex justify-end gap-2 border-t border-slate-200 pt-3 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setModalMode(null)}
                className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-bold dark:border-slate-700"
              >
                إلغاء
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white shadow hover:bg-emerald-700 disabled:opacity-50"
              >
                {busy ? "جاري الحفظ..." : "حفظ بيانات العميل"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Archive Confirmation Modal */}
      {archiveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-rose-200 bg-white p-6 shadow-2xl dark:border-rose-900 dark:bg-slate-900">
            <h3 className="text-lg font-extrabold text-rose-600">
              تأكيد أرشفة العميل: {archiveTarget.name}
            </h3>
            <p className="rounded-xl bg-rose-50 p-3 text-sm font-semibold text-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              سيتم تعطيل العميل وإخفاؤه من قوائم البيع النشطة، مع بقاء فواتيره وسنداته كاملة في التقارير.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="rounded-xl border border-slate-300 px-5 py-2.5 text-sm font-bold dark:border-slate-700"
              >
                إلغاء
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={handleArchiveCustomer}
                className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                {busy ? "جاري الأرشفة..." : "تأكيد الأرشفة"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
