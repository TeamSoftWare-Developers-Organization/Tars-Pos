import React, { useCallback, useEffect, useState } from "react";
import { Calculator, Moon, Receipt, ShoppingBag, Sun } from "lucide-react";
import type { PosBootstrapData } from "./tauri-types";
import { getPosBootstrapData } from "./services/tauriApi";
import { PosScreen } from "./components/PosScreen";
import { CustomerDebtsScreen } from "./components/CustomerDebtsScreen";
import { DailyClosingPage } from "./pages/DailyClosingPage";

type ActiveTab = "pos" | "debts" | "closing";

export function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("pos");
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [data, setData] = useState<PosBootstrapData>({
    openShift: null,
    products: [],
    customers: [],
    defaultWarehouseId: 1,
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      setError(null);
      const res = await getPosBootstrapData();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [darkMode]);

  return (
    <div
      dir="rtl"
      className="min-h-screen bg-slate-100 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100"
    >
      {/* Top Navbar */}
      <header className="border-b border-slate-200 bg-white px-6 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-600 font-black text-white shadow">
              ت
            </div>
            <div>
              <h1 className="text-lg font-extrabold text-slate-900 dark:text-white">
                Tars POS — تَرس
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                المبيعات، الديون، الخزينة والمحاسبة المزدوجة
              </p>
            </div>
          </div>

          {/* Navigation Tabs */}
          <nav className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("pos")}
              className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                activeTab === "pos"
                  ? "bg-amber-600 text-white shadow"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              <ShoppingBag className="h-4 w-4" />
              <span>نقطة البيع (POS)</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("debts")}
              className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                activeTab === "debts"
                  ? "bg-amber-600 text-white shadow"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              <Receipt className="h-4 w-4" />
              <span>الديون وسندات القبض</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab("closing")}
              className={`flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-bold transition ${
                activeTab === "closing"
                  ? "bg-amber-600 text-white shadow"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              }`}
            >
              <Calculator className="h-4 w-4" />
              <span>إغلاق اليومية</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              title="تبديل الوضع الليلي/النهاري"
              className="mr-2 flex h-10 w-10 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-400"
            >
              {darkMode ? (
                <Sun className="h-5 w-5" />
              ) : (
                <Moon className="h-5 w-5" />
              )}
            </button>
          </nav>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-7xl p-6">
        {error && (
          <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="py-20 text-center text-slate-500 dark:text-slate-400">
            جاري تحميل بيانات النظام...
          </div>
        ) : activeTab === "pos" ? (
          <PosScreen
            openShift={data.openShift}
            products={data.products}
            customers={data.customers}
            defaultWarehouseId={data.defaultWarehouseId}
            onRefreshData={loadData}
          />
        ) : activeTab === "debts" ? (
          <CustomerDebtsScreen
            openShift={data.openShift}
            customers={data.customers}
            onRefreshData={loadData}
          />
        ) : (
          <DailyClosingPage onClosingCompleted={loadData} />
        )}
      </main>
    </div>
  );
}

export default App;
