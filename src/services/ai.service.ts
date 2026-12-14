import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import { aiInsightsPredictions } from "../db/schema";
import type { AiEngineRunResult, RunAiEngineRequest } from "../tauri-types";

export type TauriInvokeFn = <T>(
  cmd: string,
  args?: Record<string, unknown>
) => Promise<T>;

/**
 * جلب أحدث التوقعات والتوصيات غير المحلولة من جدول ai_insights_predictions عبر Drizzle ORM
 */
export async function getActiveAiPredictions(limit = 50) {
  return db
    .select()
    .from(aiInsightsPredictions)
    .where(eq(aiInsightsPredictions.isResolved, false))
    .orderBy(desc(aiInsightsPredictions.createdAt))
    .limit(limit);
}

/**
 * تعليم توصية محددة في ai_insights_predictions كمُعالَجة
 */
export async function markAiPredictionResolved(predictionId: number) {
  const [updated] = await db
    .update(aiInsightsPredictions)
    .set({ isResolved: true })
    .where(eq(aiInsightsPredictions.id, predictionId))
    .returning();
  return updated ?? null;
}

/**
 * تسلسل التشغيل الموصى به في واجهة Tars POS:
 * 1. استدعاء أمر Rust `run_ai_engine` لتشغيل سكربت Python المحلي (بدون API خارجي).
 * 2. عند عودة `result.success === true`، إعادة جلب صفوف `ai_insights_predictions` فوراً لعرض تنبيهات نسبة 30%.
 */
export async function triggerLocalAiAndFetchInsights(
  invoke: TauriInvokeFn,
  request: RunAiEngineRequest = { task: "full_analysis" }
): Promise<{
  runResult: AiEngineRunResult;
  predictions: Awaited<ReturnType<typeof getActiveAiPredictions>>;
}> {
  const runResult = await invoke<AiEngineRunResult>("run_ai_engine", {
    request,
  });

  const predictions = runResult.success
    ? await getActiveAiPredictions()
    : [];

  return { runResult, predictions };
}
