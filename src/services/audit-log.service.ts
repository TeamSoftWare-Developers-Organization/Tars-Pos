import { and, desc, eq, ilike, or } from "drizzle-orm";
import { db } from "../db";
import { userAuditLogs } from "../db/schema";

export type UserAuditLogRow = typeof userAuditLogs.$inferSelect;

export interface FetchAuditLogsOptions {
  action?: string;
  search?: string;
  limit?: number;
}

/**
 * استرجاع حركات تدقيق المستخدمين من user_audit_logs بالترتيب العكسي (الأحدث أولاً)
 * مع دعم التصفية حسب نوع الحدث والبحث باسم المستخدم أو التفاصيل.
 */
export async function fetchRecentUserAuditLogs(
  options?: FetchAuditLogsOptions
): Promise<UserAuditLogRow[]> {
  const conditions = [];

  if (options?.action && options.action !== "all") {
    conditions.push(eq(userAuditLogs.action, options.action));
  }

  const q = options?.search?.trim();
  if (q) {
    conditions.push(
      or(
        ilike(userAuditLogs.username, `%${q}%`),
        ilike(userAuditLogs.details, `%${q}%`)
      )
    );
  }

  return db
    .select()
    .from(userAuditLogs)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(userAuditLogs.createdAt), desc(userAuditLogs.id))
    .limit(options?.limit ?? 100);
}
