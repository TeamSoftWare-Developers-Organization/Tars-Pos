import { and, desc, eq } from "drizzle-orm";
import { db } from "../db";
import { aiInsightsPredictions, products } from "../db/schema";

export type AiInsightFilterType =
  | "all"
  | "margin_alert"
  | "credit_ratio_alert"
  | "reorder_forecast"
  | "anomaly_detection";

export interface AiPredictionRow {
  id: number;
  insightType: string;
  productId: number | null;
  productName: string | null;
  productSku: string | null;
  title: string;
  payload: Record<string, unknown>;
  confidenceScore: string;
  isResolved: boolean;
  createdAt: Date;
}

/**
 * جلب توصيات وتنبيهات ai_insights_predictions من PostgreSQL عبر Drizzle ORM
 * مع دعم التصفية حسب نوع التنبيه وحالة المعالجة (isResolved)
 */
export async function fetchAiInsightsPredictions(options?: {
  insightType?: AiInsightFilterType;
  includeResolved?: boolean;
  limit?: number;
}): Promise<AiPredictionRow[]> {
  const conditions = [];

  if (!options?.includeResolved) {
    conditions.push(eq(aiInsightsPredictions.isResolved, false));
  }

  if (options?.insightType && options.insightType !== "all") {
    conditions.push(eq(aiInsightsPredictions.insightType, options.insightType));
  }

  const rows = await db
    .select({
      id: aiInsightsPredictions.id,
      insightType: aiInsightsPredictions.insightType,
      productId: aiInsightsPredictions.productId,
      productName: products.name,
      productSku: products.sku,
      title: aiInsightsPredictions.title,
      payload: aiInsightsPredictions.payload,
      confidenceScore: aiInsightsPredictions.confidenceScore,
      isResolved: aiInsightsPredictions.isResolved,
      createdAt: aiInsightsPredictions.createdAt,
    })
    .from(aiInsightsPredictions)
    .leftJoin(products, eq(products.id, aiInsightsPredictions.productId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(aiInsightsPredictions.createdAt))
    .limit(options?.limit ?? 100);

  return rows;
}

/**
 * تعليم توصية في ai_insights_predictions كـ "تم الإجراء (isResolved = true)"
 */
export async function resolveAiInsightPrediction(id: number) {
  const [updated] = await db
    .update(aiInsightsPredictions)
    .set({ isResolved: true })
    .where(eq(aiInsightsPredictions.id, id))
    .returning();

  return updated ?? null;
}
