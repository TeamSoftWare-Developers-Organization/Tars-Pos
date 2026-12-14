import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  BrainCircuit,
  CheckCircle2,
  Filter,
  PackageSearch,
  Percent,
  Play,
  ShieldAlert,
} from "lucide-react";
import type { AiEngineRunResult, RunAiEngineRequest } from "../tauri-types";
import type {
  AiInsightFilterType,
  AiPredictionRow,
} from "../services/ai-insights.service";

interface AiInsightsPageProps {
  initialPredictions?: AiPredictionRow[];
  onRefreshPredictions?: (
    filter: AiInsightFilterType,
    includeResolved: boolean
  ) => Promise<AiPredictionRow[]>;
  onResolvePrediction?: (id: number) => Promise<void>;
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
      "تشغيل محرك الذكاء الاصطناعي المحلي يتطلب بيئة تطبيق سطح المكتب Tauri."
    );
  }
  return internals.invoke<T>(cmd, args);
}

const INSIGHT_LABELS: Record<string, { label: string; badgeClass: string }> = {
  margin_alert: {
    label: "هامش ربح < 30%",
    badgeClass:
      "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300",
  },
  credit_ratio_alert: {
    label: "سقف الآجل > 30%",
    badgeClass:
      "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-300",
  },
  reorder_forecast: {
    label: "توقع إعادة طلب",
    badgeClass:
      "bg-blue-100 text-blue-800 dark:bg-blue-950/60 dark:text-blue-300",
  },
  anomaly_detection: {
    label: "فرق إغلاق يومية",
    badgeClass:
      "bg-purple-100 text-purple-800 dark:bg-purple-950/60 dark:text-purple-300",
  },
};

export function AiInsightsPage({
  initialPredictions = [],
  onRefreshPredictions,
  onResolvePrediction,
}: AiInsightsPageProps) {
  const [predictions, setPredictions] =
    useState<AiPredictionRow[]>(initialPredictions);
  const [filter, setFilter] = useState<AiInsightFilterType>("all");
  const [includeResolved, setIncludeResolved] = useState(false);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<AiEngineRunResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const filteredPredictions = useMemo(() => {
    return predictions.filter((item) => {
      if (!includeResolved && item.isResolved) return false;
      if (filter !== "all" && item.insightType !== filter) return false;
      return true;
    });
  }, [predictions, filter, includeResolved]);

  const stats = useMemo(() => {
    const active = predictions.filter((p) => !p.isResolved);
    return {
      totalActive: active.length,
      marginAlerts: active.filter((p) => p.insightType === "margin_alert").length,
      creditAlerts: active.filter((p) => p.insightType === "credit_ratio_alert")
        .length,
      reorderAlerts: active.filter((p) => p.insightType === "reorder_forecast")
        .length,
    };
  }, [predictions]);

  const handleRunEngine = async (
    task: RunAiEngineRequest["task"] = "full_analysis"
  ) => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const result = await invokeTauri<AiEngineRunResult>("run_ai_engine", {
        request: { task },
      });
      setLastRun(result);

      if (result.success) {
        if (onRefreshPredictions) {
          const fresh = await onRefreshPredictions(filter, includeResolved);
          setPredictions(fresh);
        } else if (result.recommendations.length > 0) {
          // عرض فوري لمخرجات المحرك حتى بدون استعلام إضافي
          const mapped: AiPredictionRow[] = result.recommendations.map(
            (rec, idx) => ({
              id: Date.now() + idx,
              insightType: String(rec.type ?? "margin_alert"),
              productId:
                typeof rec.productId === "number" ? rec.productId : null,
              productName:
                typeof rec.productName === "string" ? rec.productName : null,
              productSku: typeof rec.sku === "string" ? rec.sku : null,
              title: String(rec.message ?? "توصية ذكية جديدة"),
              payload: rec,
              confidenceScore: "90.00",
              isResolved: false,
              createdAt: new Date(),
            })
          );
          setPredictions(mapped);
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const handleMarkResolved = async (id: number) => {
    try {
      if (onResolvePrediction) {
        await onResolvePrediction(id);
      }
      setPredictions((prev) =>
        prev.map((item) =>
          item.id === id ? { ...item, isResolved: true } : item
        )
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="space-y-6" dir="rtl">
      {/* الرأس وزر تشغيل المحرك المحلي */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-600 text-white shadow">
            <BrainCircuit className="h-6 w-6" />
          </div>
          <div>
            <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
              لوحة الذكاء الاصطناعي المحلي وتنبيهات نسبة 30%
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              يعمل محلياً عبر Python وPostgreSQL بدون إنترنت أو API خارجي — تحليل هامش الربح، سقف الآجل، ونواقص المخزون.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={() => handleRunEngine("full_analysis")}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-extrabold text-white shadow hover:bg-indigo-700 disabled:opacity-60"
        >
          <Play className="h-4 w-4" />
          <span>{running ? "جاري تشغيل المحرك المحلي..." : "تشغيل التحليل الذكي الآن"}</span>
        </button>
      </div>

      {/* بطاقات ملخص تنبيهات 30% */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
          <div className="flex items-center justify-between text-xs font-bold text-slate-500">
            <span>إجمالي التنبيهات النشطة</span>
            <ShieldAlert className="h-4 w-4 text-indigo-500" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black">{stats.totalActive}</p>
        </div>

        <div className="rounded-2xl border border-amber-200 bg-amber-50/60 p-4 shadow-sm dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex items-center justify-between text-xs font-bold text-amber-800 dark:text-amber-300">
            <span>هامش ربح أقل من 30%</span>
            <Percent className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-amber-700 dark:text-amber-300">
            {stats.marginAlerts}
          </p>
        </div>

        <div className="rounded-2xl border border-rose-200 bg-rose-50/60 p-4 shadow-sm dark:border-rose-900/50 dark:bg-rose-950/20">
          <div className="flex items-center justify-between text-xs font-bold text-rose-800 dark:text-rose-300">
            <span>تجاوز سقف الآجل 30%</span>
            <AlertTriangle className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-rose-700 dark:text-rose-300">
            {stats.creditAlerts}
          </p>
        </div>

        <div className="rounded-2xl border border-blue-200 bg-blue-50/60 p-4 shadow-sm dark:border-blue-900/50 dark:bg-blue-950/20">
          <div className="flex items-center justify-between text-xs font-bold text-blue-800 dark:text-blue-300">
            <span>توقعات إعادة الطلب</span>
            <PackageSearch className="h-4 w-4" />
          </div>
          <p className="mt-2 font-mono text-2xl font-black text-blue-700 dark:text-blue-300">
            {stats.reorderAlerts}
          </p>
        </div>
      </div>

      {/* نتيجة آخر تشغيل */}
      {lastRun && (
        <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
          <p className="font-bold">{lastRun.summary}</p>
          <p className="mt-1 text-xs opacity-80">
            المدة: {lastRun.durationMs}ms | المفسّر: {lastRun.pythonBinUsed}
          </p>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-sm font-semibold text-rose-800 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
          {errorMsg}
        </div>
      )}

      {/* شريط التصفية */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900">
        <div className="flex flex-wrap items-center gap-2">
          <Filter className="h-4 w-4 text-slate-400" />
          {(
            [
              ["all", "الكل"],
              ["margin_alert", "هامش الربح (30%)"],
              ["credit_ratio_alert", "سقف الآجل (30%)"],
              ["reorder_forecast", "نواقص وإعادة طلب"],
              ["anomaly_detection", "فروقات اليومية"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                filter === key
                  ? "bg-indigo-600 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-300">
          <input
            type="checkbox"
            checked={includeResolved}
            onChange={(e) => setIncludeResolved(e.target.checked)}
            className="rounded border-slate-300"
          />
          <span>إظهار التنبيهات المُعالَجة</span>
        </label>
      </div>

      {/* قائمة التوصيات */}
      <div className="space-y-3">
        {filteredPredictions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-700 dark:bg-slate-900">
            لا توجد تنبيهات نشطة ضمن هذه التصفية حالياً — اضغط &quot;تشغيل التحليل الذكي الآن&quot; لفحص أحدث بيانات المخزون والمبيعات.
          </div>
        ) : (
          filteredPredictions.map((item) => {
            const meta = INSIGHT_LABELS[item.insightType] ?? {
              label: item.insightType,
              badgeClass: "bg-slate-100 text-slate-700",
            };
            const message =
              typeof item.payload?.message === "string"
                ? item.payload.message
                : item.title;

            return (
              <div
                key={item.id}
                className={`flex flex-wrap items-center justify-between gap-4 rounded-2xl border p-4 shadow-sm transition ${
                  item.isResolved
                    ? "border-slate-200 bg-slate-50 opacity-70 dark:border-slate-800 dark:bg-slate-900/50"
                    : "border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900"
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${meta.badgeClass}`}
                    >
                      {meta.label}
                    </span>
                    {item.productSku && (
                      <span className="font-mono text-xs text-slate-500">
                        SKU: {item.productSku}
                      </span>
                    )}
                    <span className="text-xs text-slate-400">
                      ثقة: {item.confidenceScore}%
                    </span>
                  </div>
                  <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                    {item.title}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    {message}
                  </p>
                </div>

                {item.isResolved ? (
                  <span className="inline-flex items-center gap-1 rounded-xl bg-emerald-100 px-3 py-1.5 text-xs font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    تم الإجراء
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleMarkResolved(item.id)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-600 px-4 py-2 text-xs font-bold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-400 dark:hover:bg-emerald-950/40"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    <span>تم الإجراء</span>
                  </button>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export default AiInsightsPage;
