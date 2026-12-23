import React, { useEffect, useState } from "react";
import {
  Boxes,
  BrainCircuit,
  Calculator,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Database,
  DatabaseBackup,
  FilePlus2,
  FileText,
  History,
  Lock,
  LogOut,
  Moon,
  PanelRightClose,
  PanelRightOpen,
  Printer,
  Receipt,
  RotateCcw,
  Settings,
  Shield,
  ShoppingBag,
  Sun,
  Truck,
  Users,
  Wifi,
  X,
} from "lucide-react";
import type {
  BackupResult,
  DailyClosingSummary,
  PosBootstrapData,
} from "./tauri-types";
import { getDailyClosingHistory } from "./services/tauriApi";
import {
  DEFAULT_SYSTEM_SETTINGS,
  type TarsSystemSettings,
} from "./services/settings.service";
import {
  type AuthenticatedSession,
  type PermissionCode,
  hasPermission,
} from "./services/auth.service";
import { PosScreen } from "./components/PosScreen";
import { CustomerDebtsScreen } from "./components/CustomerDebtsScreen";
import { ReturnsScreen } from "./components/ReturnsScreen";
import { BackupManagerScreen } from "./components/BackupManagerScreen";
import { DailyClosingPrintReport } from "./components/DailyClosingPrintReport";
import { SalesInvoicesArchiveScreen } from "./components/SalesInvoicesArchiveScreen";
import { OperationsAndDamagedScreen } from "./components/OperationsAndDamagedScreen";
import { CustomersDirectoryScreen } from "./components/CustomersDirectoryScreen";
import { DailyClosingPage } from "./pages/DailyClosingPage";
import { AiInsightsPage } from "./pages/AiInsightsPage";
import { BackupRestorePage } from "./pages/BackupRestorePage";
import { SystemSettingsPage } from "./pages/SystemSettingsPage";
import { UsersAndRolesPage } from "./pages/UsersAndRolesPage";
import { PaymentMethodsPage } from "./pages/PaymentMethodsPage";
import {
  type ActiveInventoryTab,
  InventoryWorkspacePage,
} from "./pages/InventoryWorkspacePage";
import { tauriInventoryService } from "./services/inventory-adapter.service";

export type AppSectionId =
  | "pos"
  | "sales_archive"
  | "customers"
  | "debts"
  | "payment_methods"
  | "returns"
  | "operations"
  | "inventory"
  | "purchases"
  | "periodic_audit"
  | "daily_closing"
  | "closing_reports"
  | "ai_insights"
  | "backup_restore"
  | "backup_profiles"
  | "settings"
  | "users";

interface AppShellProps {
  session: AuthenticatedSession;
  onLockSession: () => void;
  onLogout: () => void;
  data: PosBootstrapData;
  loading: boolean;
  error: string | null;
  onRefreshData: () => Promise<void>;
}

const NAV_ITEMS: {
  id: AppSectionId;
  label: string;
  permission: PermissionCode;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: "pos", label: "نقطة البيع (POS)", permission: "pos.sell", icon: ShoppingBag },
  { id: "sales_archive", label: "أرشيف فواتير البيع", permission: "pos.sell", icon: FileText },
  { id: "customers", label: "العملاء", permission: "treasury.manage", icon: Users },
  { id: "debts", label: "الديون وسندات القبض", permission: "treasury.manage", icon: Receipt },
  { id: "payment_methods", label: "طرق الدفع والخزائن", permission: "treasury.manage", icon: CreditCard },
  { id: "returns", label: "مرتجعات البيع والشراء", permission: "pos.sell", icon: RotateCcw },
  { id: "operations", label: "النقل والتالف والآجل", permission: "inventory.view", icon: Truck },
  { id: "inventory", label: "المخزون (الزيوت والفلاتر)", permission: "inventory.view", icon: Boxes },
  { id: "purchases", label: "فواتير المشتريات", permission: "inventory.view", icon: FilePlus2 },
  { id: "periodic_audit", label: "الجرد المستمر والدوري", permission: "inventory.view", icon: ClipboardCheck },
  { id: "daily_closing", label: "إغلاق اليومية", permission: "closing.manage", icon: Calculator },
  { id: "closing_reports", label: "تقارير وطباعة الإغلاق", permission: "closing.manage", icon: History },
  { id: "ai_insights", label: "الذكاء الاصطناعي (30%)", permission: "ai.view", icon: BrainCircuit },
  { id: "backup_restore", label: "النسخ الاحتياطي والاستعادة", permission: "backup.manage", icon: DatabaseBackup },
  { id: "backup_profiles", label: "قواعد بيانات النسخ الاحتياطي", permission: "backup.manage", icon: Database },
  { id: "settings", label: "إعدادات النظام", permission: "settings.manage", icon: Settings },
  { id: "users", label: "المستخدمون والصلاحيات", permission: "users.manage", icon: Shield },
];

export function AppShell({
  session,
  onLockSession,
  onLogout,
  data,
  loading,
  error,
  onRefreshData,
}: AppShellProps) {
  const [activeSection, setActiveSection] = useState<AppSectionId>("pos");
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem("tars_sidebar_collapsed") === "true";
    } catch {
      return false;
    }
  });
  const [darkMode, setDarkMode] = useState(false);
  const [backingUp, setBackingUp] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [liveSettings, setLiveSettings] = useState<TarsSystemSettings>(
    DEFAULT_SYSTEM_SETTINGS
  );
  const [closingHistory, setClosingHistory] = useState<DailyClosingSummary[]>([]);
  const [selectedPrintShift, setSelectedPrintShift] =
    useState<DailyClosingSummary | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(
        "tars_sidebar_collapsed",
        String(sidebarCollapsed)
      );
    } catch {
      // ignore storage errors
    }
  }, [sidebarCollapsed]);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  useEffect(() => {
    if (!backupNotice) return;
    const timer = window.setTimeout(() => {
      setBackupNotice(null);
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [backupNotice]);

  useEffect(() => {
    if (activeSection === "pos") {
      onRefreshData().catch(() => {});
    }
  }, [activeSection]);

  const loadClosingReports = React.useCallback(() => {
    getDailyClosingHistory()
      .then((history) => {
        setClosingHistory(history);
        setSelectedPrintShift((prev) => {
          if (history.length === 0) return null;
          if (prev) {
            const matched = history.find(
              (item) => item.dailyClosingId === prev.dailyClosingId
            );
            if (matched) return matched;
          }
          return history[0];
        });
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (activeSection === "closing_reports") {
      loadClosingReports();
    }
  }, [activeSection, loadClosingReports]);

  // عودة آمنة إلى أول شاشة مسموحة إذا تغيّرت الصلاحيات أو لم يملك المستخدم صلاحية الشاشة الحالية
  useEffect(() => {
    const currentItem = NAV_ITEMS.find((i) => i.id === activeSection);
    if (!currentItem || !hasPermission(session, currentItem.permission)) {
      const firstAllowed = NAV_ITEMS.find((i) =>
        hasPermission(session, i.permission)
      );
      if (firstAllowed && firstAllowed.id !== activeSection) {
        setActiveSection(firstAllowed.id);
      }
    }
  }, [session, activeSection]);

  const isTauriRuntime = Boolean(
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  );

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) root.classList.add("dark");
    else root.classList.remove("dark");
  }, [darkMode]);

  const handleQuickBackup = async () => {
    setBackingUp(true);
    setBackupNotice(null);
    try {
      const internals = (window as unknown as {
        __TAURI_INTERNALS__?: {
          invoke: <R>(c: string, a?: Record<string, unknown>) => Promise<R>;
        };
      }).__TAURI_INTERNALS__;

      if (!internals?.invoke) {
        setBackupNotice("النسخ الاحتياطي السريع يعمل داخل تطبيق سطح المكتب Tauri.");
        return;
      }

      const res = await internals.invoke<BackupResult>(
        "create_database_backup",
        { backupType: "manual_quick" }
      );
      setBackupNotice(
        res.success
          ? `تم أخذ نسخة احتياطية بنجاح (${res.filePath})`
          : "تعذر إنشاء النسخة الاحتياطية."
      );
    } catch (err) {
      setBackupNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setBackingUp(false);
    }
  };

  const inventoryTabForSection: ActiveInventoryTab =
    activeSection === "purchases"
      ? "purchases"
      : activeSection === "periodic_audit"
        ? "periodic"
        : "products";

  return (
    <div
      dir="rtl"
      className="flex min-h-screen bg-slate-100 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100"
    >
      {/* القائمة الجانبية (Sidebar) */}
      <aside
        className={`flex shrink-0 flex-col border-l border-slate-200 bg-white transition-all duration-200 dark:border-slate-800 dark:bg-slate-900 ${
          sidebarCollapsed
            ? "hidden sm:flex sm:w-16"
            : "w-64"
        }`}
      >
        <div
          className={`flex items-center border-b border-slate-200 py-4 dark:border-slate-800 ${
            sidebarCollapsed ? "justify-center px-2" : "justify-between gap-2 px-4"
          }`}
        >
          {!sidebarCollapsed && (
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-600 font-black text-white shadow">
                ت
              </div>
              <div className="min-w-0">
                <h1 className="truncate text-base font-extrabold text-slate-900 dark:text-white">
                  {liveSettings.shopName}
                </h1>
                <p className="truncate text-[11px] text-slate-500 dark:text-slate-400">
                  معيار الربح والآجل: {liveSettings.targetProfitMarginPercent}% / {liveSettings.maxCreditRatio}%
                </p>
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((prev) => !prev)}
            title={
              sidebarCollapsed
                ? "توسيع القائمة الجانبية (Ctrl+B)"
                : "طيّ القائمة الجانبية (Ctrl+B)"
            }
            aria-label="تبديل القائمة الجانبية"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            {sidebarCollapsed ? (
              <PanelRightOpen className="h-4 w-4" />
            ) : (
              <PanelRightClose className="h-4 w-4" />
            )}
          </button>
        </div>

        <nav className={`flex-1 space-y-1.5 ${sidebarCollapsed ? "p-2" : "p-3"}`}>
          {NAV_ITEMS.filter((item) => hasPermission(session, item.permission)).map((item) => {
            const Icon = item.icon;
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                onClick={() => setActiveSection(item.id)}
                className={`flex w-full items-center rounded-xl py-2.5 text-sm font-bold transition ${
                  sidebarCollapsed ? "justify-center px-2" : "gap-3 px-4"
                } ${
                  isActive
                    ? item.id === "ai_insights"
                      ? "bg-indigo-600 text-white shadow"
                      : "bg-amber-600 text-white shadow"
                    : "text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>

        <div
          className={`border-t border-slate-200 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400 ${
            sidebarCollapsed ? "flex justify-center p-3" : "p-4"
          }`}
        >
          <div className="flex items-center gap-2" title={isTauriRuntime ? "Tauri Desktop (محلي)" : "وضع التطوير (Web)"}>
            <Wifi className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
            {!sidebarCollapsed && (
              <span>
                البيئة: {isTauriRuntime ? "Tauri Desktop (محلي)" : "وضع التطوير (Web)"}
              </span>
            )}
          </div>
        </div>
      </aside>

      {/* المحتوى الرئيسي */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {/* الشريط العلوي */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-6 py-3.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSidebarCollapsed((prev) => !prev)}
              title="فتح / إغلاق القائمة الجانبية (Ctrl+B)"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 sm:hidden dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              {sidebarCollapsed ? (
                <PanelRightOpen className="h-4 w-4" />
              ) : (
                <PanelRightClose className="h-4 w-4" />
              )}
            </button>
            <h2 className="text-base font-extrabold text-slate-800 dark:text-slate-100">
              {NAV_ITEMS.find((i) => i.id === activeSection)?.label}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            {hasPermission(session, "backup.manage") && (
              <button
                type="button"
                disabled={backingUp}
                onClick={handleQuickBackup}
                className="inline-flex items-center gap-2 rounded-xl border border-emerald-600 px-3.5 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 disabled:opacity-60 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
              >
                <DatabaseBackup className="h-4 w-4" />
                <span>{backingUp ? "جاري النسخ..." : "نسخ احتياطي سريع"}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onLockSession}
              title="قفل الجلسة السريع"
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
            >
              <Lock className="h-3.5 w-3.5" />
              <span>قفل</span>
            </button>

            <button
              type="button"
              onClick={onLogout}
              title="تسجيل الخروج"
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>خروج</span>
            </button>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              title="تبديل الوضع الليلي/النهاري"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-amber-400"
            >
              {darkMode ? (
                <Sun className="h-4 w-4" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto p-6">
          {backupNotice && (
            <div className="mb-4 flex items-center justify-between gap-2 rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>{backupNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setBackupNotice(null)}
                aria-label="إغلاق التنبيه"
                className="rounded-lg p-1 text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300 dark:hover:bg-emerald-900/50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}

          {error && (
            <div className="mb-4 rounded-xl border border-rose-300 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
              {error}
            </div>
          )}

          {loading ? (
            <div className="py-20 text-center text-slate-500 dark:text-slate-400">
              جاري تحميل بيانات النظام...
            </div>
          ) : activeSection === "pos" ? (
            <PosScreen
              openShift={data.openShift}
              products={data.products}
              categories={data.categories ?? []}
              customers={data.customers}
              defaultWarehouseId={data.defaultWarehouseId}
              nextInvoiceNumber={data.nextInvoiceNumber}
              onRefreshData={onRefreshData}
              onNavigateToDailyClosing={() => setActiveSection("daily_closing")}
            />
          ) : activeSection === "payment_methods" ? (
            <PaymentMethodsPage />
          ) : activeSection === "sales_archive" ? (
            <SalesInvoicesArchiveScreen
              onNavigateToReturn={() => setActiveSection("returns")}
            />
          ) : activeSection === "customers" ? (
            <CustomersDirectoryScreen
              customers={data.customers}
              onRefreshData={onRefreshData}
            />
          ) : activeSection === "debts" ? (
            <CustomerDebtsScreen
              openShift={data.openShift}
              customers={data.customers}
              onRefreshData={onRefreshData}
            />
          ) : activeSection === "returns" ? (
            <ReturnsScreen
              openShift={data.openShift}
              products={data.products}
              customers={data.customers}
              defaultWarehouseId={data.defaultWarehouseId}
              onRefreshData={onRefreshData}
            />
          ) : activeSection === "operations" ? (
            <OperationsAndDamagedScreen
              openShift={data.openShift}
              products={data.products}
              defaultWarehouseId={data.defaultWarehouseId}
              onRefreshData={onRefreshData}
            />
          ) : activeSection === "inventory" ||
            activeSection === "purchases" ||
            activeSection === "periodic_audit" ? (
            <InventoryWorkspacePage
              initialTab={inventoryTabForSection}
              key={inventoryTabForSection}
              service={tauriInventoryService}
              onDataChanged={onRefreshData}
            />
          ) : activeSection === "daily_closing" ? (
            <DailyClosingPage onClosingCompleted={onRefreshData} />
          ) : activeSection === "closing_reports" ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <div className="no-print space-y-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
                <div className="flex items-center justify-between border-b border-slate-200 pb-3 dark:border-slate-800">
                  <h2 className="text-base font-bold">
                    سجل الإغلاقات اليومية ({closingHistory.length})
                  </h2>
                  <button
                    type="button"
                    onClick={loadClosingReports}
                    className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200"
                  >
                    تحديث السجل
                  </button>
                </div>
                {closingHistory.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700 dark:text-slate-400">
                    لا توجد تقارير إغلاق يومية مسجلة حالياً.
                  </p>
                ) : (
                  closingHistory.map((item) => (
                    <button
                      key={item.dailyClosingId}
                      type="button"
                      onClick={() => setSelectedPrintShift(item)}
                      className={`flex w-full items-center justify-between rounded-xl border p-3.5 text-right transition ${
                        selectedPrintShift?.dailyClosingId === item.dailyClosingId
                          ? "border-amber-500 bg-amber-50 dark:bg-amber-950/30"
                          : "border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/60"
                      }`}
                    >
                      <div>
                        <p className="font-bold">
                          يومية {item.businessDate || `#${item.dailyClosingId}`}
                        </p>
                        <p className="text-xs text-slate-500">
                          {item.status === "closed" ? "مغلقة" : "مفتوحة (حية)"} • المبيعات:{" "}
                          {item.totalRevenueAllChannels} د.ل • المتوقع:{" "}
                          {Math.abs(Number(item.expectedCashInDrawer || 0)).toFixed(2)} د.ل
                        </p>
                      </div>
                      <span className="text-xs font-bold text-amber-600">
                        معاينة وطباعة
                      </span>
                    </button>
                  ))
                )}
              </div>
              <div className="space-y-3 lg:col-span-7">
                {selectedPrintShift && (
                  <>
                    <div className="no-print flex justify-end">
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="flex items-center gap-2 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-bold text-white shadow hover:bg-sky-700"
                      >
                        <Printer className="h-4 w-4" />
                        <span>طباعة التقرير</span>
                      </button>
                    </div>
                    <DailyClosingPrintReport summary={selectedPrintShift} />
                  </>
                )}
              </div>
            </div>
          ) : activeSection === "ai_insights" ? (
            <AiInsightsPage />
          ) : activeSection === "backup_restore" ? (
            <BackupRestorePage onRestoreSuccess={onRefreshData} />
          ) : activeSection === "backup_profiles" ? (
            <BackupManagerScreen />
          ) : activeSection === "settings" ? (
            <SystemSettingsPage
              initialSettings={liveSettings}
              openShift={data.openShift}
              onSettingsUpdated={(updated) => setLiveSettings(updated)}
              onNavigateToDailyClosing={() => setActiveSection("daily_closing")}
              onDataReset={async () => {
                setClosingHistory([]);
                setSelectedPrintShift(null);
                await onRefreshData();
              }}
            />
          ) : (
            <UsersAndRolesPage currentSession={session} />
          )}
        </main>
      </div>
    </div>
  );
}

export default AppShell;
