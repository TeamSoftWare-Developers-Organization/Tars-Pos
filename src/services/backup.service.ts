import { desc } from "drizzle-orm";
import { db } from "../db";
import { backupLogs } from "../db/schema";

export type BackupLogRow = typeof backupLogs.$inferSelect;

/**
 * جلب سجل النسخ الاحتياطية والاستعادة من جدول backup_logs عبر Drizzle ORM
 */
export async function fetchBackupLogs(limit = 50): Promise<BackupLogRow[]> {
  return db
    .select()
    .from(backupLogs)
    .orderBy(desc(backupLogs.createdAt))
    .limit(limit);
}
