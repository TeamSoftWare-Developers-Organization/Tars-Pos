import { inArray } from "drizzle-orm";
import { db } from "../db";
import { systemSettings } from "../db/schema";

export interface TarsSystemSettings {
  shopName: string;
  backupDir: string;
  targetProfitMarginPercent: string;
  maxCreditRatio: string;
}

export const DEFAULT_SYSTEM_SETTINGS: TarsSystemSettings = {
  shopName: "Tars POS — تَرس",
  backupDir: "./backups",
  targetProfitMarginPercent: "30",
  maxCreditRatio: "30",
};

const SETTING_KEYS = [
  "shop_name",
  "backup_dir",
  "target_profit_margin_percent",
  "max_credit_ratio",
] as const;

/**
 * قراءة إعدادات النظام من جدول system_settings عبر Drizzle ORM
 */
export async function fetchSystemSettings(): Promise<TarsSystemSettings> {
  const rows = await db
    .select({
      key: systemSettings.key,
      value: systemSettings.value,
    })
    .from(systemSettings)
    .where(inArray(systemSettings.key, [...SETTING_KEYS]));

  const map = new Map(rows.map((r) => [r.key, r.value]));

  return {
    shopName: map.get("shop_name") ?? DEFAULT_SYSTEM_SETTINGS.shopName,
    backupDir: map.get("backup_dir") ?? DEFAULT_SYSTEM_SETTINGS.backupDir,
    targetProfitMarginPercent:
      map.get("target_profit_margin_percent") ??
      DEFAULT_SYSTEM_SETTINGS.targetProfitMarginPercent,
    maxCreditRatio:
      map.get("max_credit_ratio") ?? DEFAULT_SYSTEM_SETTINGS.maxCreditRatio,
  };
}

/**
 * حفظ أو تحديث إعدادات النظام في system_settings داخل معاملة ذرية (Upsert: update إن وُجد أو insert)
 */
export async function saveSystemSettings(
  input: TarsSystemSettings
): Promise<TarsSystemSettings> {
  const entries = [
    {
      key: "shop_name",
      value: input.shopName.trim() || DEFAULT_SYSTEM_SETTINGS.shopName,
      description: "اسم المحل التجاري الظاهر في الواجهة والإيصالات",
    },
    {
      key: "backup_dir",
      value: input.backupDir.trim() || DEFAULT_SYSTEM_SETTINGS.backupDir,
      description: "مجلد حفظ النسخ الاحتياطية المحلية",
    },
    {
      key: "target_profit_margin_percent",
      value: input.targetProfitMarginPercent.trim() || "30",
      description: "نسبة هامش الربح المستهدفة (افتراضياً 30%)",
    },
    {
      key: "max_credit_ratio",
      value: input.maxCreditRatio.trim() || "30",
      description: "الحد الأقصى لنسبة المبيعات الآجلة (افتراضياً 30%)",
    },
  ];

  await db.transaction(async (tx) => {
    for (const entry of entries) {
      await tx
        .insert(systemSettings)
        .values({
          key: entry.key,
          value: entry.value,
          description: entry.description,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            value: entry.value,
            description: entry.description,
            updatedAt: new Date(),
          },
        });
    }
  });

  return {
    shopName: entries[0].value,
    backupDir: entries[1].value,
    targetProfitMarginPercent: entries[2].value,
    maxCreditRatio: entries[3].value,
  };
}
