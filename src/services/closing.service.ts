import { and, eq, gte, ne, sql } from "drizzle-orm";
import { db } from "../db";
import {
  dailyClosings,
  invoicePayments,
  paymentMethods,
  salesInvoices,
  treasuryAccounts,
  treasuryTransactions,
} from "../db/schema";
import type {
  BackupResult,
  DailyClosingVariances,
} from "../tauri-types";
import { fromCents, toCents } from "../utils/decimal";

export interface TodayClosingTotals {
  openingCash: string;
  cashIn: string;
  cashOut: string;
  expectedCash: string;
  expectedTransfer: string;
  expectedCredit: string;
  totalSales: string;
}

export interface SaveDailyClosingInput {
  openingCash: string;
  cashOut: string;
  totalSales: string;
  variances: DailyClosingVariances;
  notes?: string | null;
  closedByUserId?: number | null;
}

export type TauriInvokeFn = <T>(
  cmd: string,
  args?: Record<string, unknown>
) => Promise<T>;

/**
 * جلب إجماليات اليوم الحالي مباشرة من PostgreSQL عبر Drizzle ORM (بدون نظام ورديات):
 * - مجموع الدفعات النقدية (cash)
 * - مجموع التحويلات والبطاقات (!= cash)
 * - المصروفات النقدية من خزينة الكاش
 * - مجموع الآجل (remaining_amount) من فواتير اليوم
 */
export async function fetchTodayTotals(): Promise<TodayClosingTotals> {
  const startOfDay = new Date();
  startOfDay.setHours(0, 0, 0, 0);

  // 1. رصيد الكاش الافتتاحي (الرصيد الحالي لخزينة الكاش أو 0.00)
  const mainCash = await db.query.treasuryAccounts.findFirst({
    where: eq(treasuryAccounts.code, "MAIN_CASH"),
  });
  const openingCashCents = mainCash ? toCents(mainCash.balance) : 0n;

  // 2. دفعات اليوم مفصولة بين الكاش والتحويل/البطاقات
  const paymentRows = await db
    .select({
      code: paymentMethods.code,
      total: sql<string>`COALESCE(SUM(${invoicePayments.amount}), 0)::text`,
    })
    .from(invoicePayments)
    .innerJoin(salesInvoices, eq(salesInvoices.id, invoicePayments.salesInvoiceId))
    .innerJoin(paymentMethods, eq(paymentMethods.id, invoicePayments.paymentMethodId))
    .where(
      and(
        gte(salesInvoices.createdAt, startOfDay),
        ne(salesInvoices.status, "cancelled")
      )
    )
    .groupBy(paymentMethods.code);

  let cashInCents = 0n;
  let transferInCents = 0n;
  for (const row of paymentRows) {
    const amt = toCents(row.total);
    if (row.code === "cash") {
      cashInCents += amt;
    } else {
      transferInCents += amt;
    }
  }

  // 3. المصروفات النقدية لليوم من خزينة الكاش فقط
  const [expenseRow] = await db
    .select({
      total: sql<string>`COALESCE(SUM(${treasuryTransactions.amount}), 0)::text`,
    })
    .from(treasuryTransactions)
    .innerJoin(
      treasuryAccounts,
      eq(treasuryAccounts.id, treasuryTransactions.treasuryAccountId)
    )
    .where(
      and(
        gte(treasuryTransactions.createdAt, startOfDay),
        eq(treasuryTransactions.txType, "outflow"),
        eq(treasuryAccounts.type, "cash_box")
      )
    );

  const cashOutCents = toCents(expenseRow?.total ?? "0.00");

  // 4. إجمالي المبيعات وإجمالي الآجل (remaining_amount) من فواتير اليوم
  const [salesRow] = await db
    .select({
      totalSales: sql<string>`COALESCE(SUM(${salesInvoices.totalAmount}), 0)::text`,
      totalCredit: sql<string>`COALESCE(SUM(${salesInvoices.remainingAmount}), 0)::text`,
    })
    .from(salesInvoices)
    .where(
      and(
        gte(salesInvoices.createdAt, startOfDay),
        ne(salesInvoices.status, "cancelled")
      )
    );

  const totalSalesCents = toCents(salesRow?.totalSales ?? "0.00");
  const expectedCreditCents = toCents(salesRow?.totalCredit ?? "0.00");
  const expectedCashCents = openingCashCents + cashInCents - cashOutCents;

  return {
    openingCash: fromCents(openingCashCents),
    cashIn: fromCents(cashInCents),
    cashOut: fromCents(cashOutCents),
    expectedCash: fromCents(expectedCashCents),
    expectedTransfer: fromCents(transferInCents),
    expectedCredit: fromCents(expectedCreditCents),
    totalSales: fromCents(totalSalesCents),
  };
}

/**
 * اعتماد وحفظ إغلاق اليومية في جدول daily_closings (بالفروقات الثلاثة: كاش، تحويل، آجل)
 * ضمن معاملة ذرية (db.transaction) ثم تنفيذ نسخة احتياطية فورية عبر أمر Rust `create_database_backup`.
 */
export async function saveDailyClosing(
  input: SaveDailyClosingInput,
  invoke?: TauriInvokeFn
): Promise<{
  closing: typeof dailyClosings.$inferSelect;
  backup: BackupResult | null;
}> {
  const closing = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(dailyClosings)
      .values({
        closingDate: new Date(),
        closedByUserId: input.closedByUserId ?? null,
        status: "closed",
        openingCashBalance: input.openingCash,
        expectedCashTotal: input.variances.expectedCash,
        actualCashCounted: input.variances.actualCash,
        cashDifference: input.variances.cashVariance,
        expectedTransfer: input.variances.expectedTransfer,
        actualTransfer: input.variances.actualTransfer,
        transferVariance: input.variances.transferVariance,
        expectedCredit: input.variances.expectedCredit,
        actualCredit: input.variances.actualCredit,
        creditVariance: input.variances.creditVariance,
        totalBankTransfers: input.variances.actualTransfer,
        totalSales: input.totalSales,
        totalExpenses: input.cashOut,
        notes: input.notes?.trim() || null,
        closedAt: new Date(),
      })
      .returning();

    return inserted;
  });

  let backup: BackupResult | null = null;
  if (invoke) {
    backup = await invoke<BackupResult>("create_database_backup", {
      backupType: "pre_closing",
    });
  }

  return { closing, backup };
}
