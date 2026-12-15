import { and, asc, desc, eq, ne } from "drizzle-orm";
import { db } from "../db";
import {
  customers,
  paymentMethods,
  receiptVouchers,
  salesInvoices,
  suppliers,
  treasuryAccounts,
} from "../db/schema";
import type { CustomerStatementLine } from "../components/print/TreasuryAndCustomerPrint";
import { fromCents, toCents } from "../utils/decimal";
import {
  createPaymentVoucher,
  createReceiptVoucher,
} from "./treasury.service";

export interface TreasuryCustomersAdapter {
  loadCustomers: () => Promise<(typeof customers.$inferSelect)[]>;
  loadSuppliers: () => Promise<(typeof suppliers.$inferSelect)[]>;
  loadTreasuries: () => Promise<(typeof treasuryAccounts.$inferSelect)[]>;
  loadPaymentMethods: () => Promise<(typeof paymentMethods.$inferSelect)[]>;
  loadCustomerStatement: (customerId: number) => Promise<CustomerStatementLine[]>;
  createReceiptVoucher: typeof createReceiptVoucher;
  createPaymentVoucher: typeof createPaymentVoucher;
}

/**
 * محوّل البيانات لشاشة العملاء وسندات القبض والصرف وكشف الحساب التراكمي
 */
export const drizzleTreasuryCustomersAdapter: TreasuryCustomersAdapter = {
  async loadCustomers() {
    return db
      .select()
      .from(customers)
      .where(eq(customers.isActive, true))
      .orderBy(desc(customers.currentDebt));
  },

  async loadSuppliers() {
    return db
      .select()
      .from(suppliers)
      .where(eq(suppliers.isActive, true))
      .orderBy(desc(suppliers.currentBalance));
  },

  async loadTreasuries() {
    return db
      .select()
      .from(treasuryAccounts)
      .where(eq(treasuryAccounts.isActive, true));
  },

  async loadPaymentMethods() {
    return db
      .select()
      .from(paymentMethods)
      .where(eq(paymentMethods.isActive, true));
  },

  /**
   * تجميع الفواتير الآجلة (remainingAmount > 0) وسندات القبض للعميل وترتيبها زمنياً لحساب الرصيد التراكمي بدقة
   */
  async loadCustomerStatement(customerId: number): Promise<CustomerStatementLine[]> {
    const [invoices, vouchers] = await Promise.all([
      db
        .select({
          invoiceNumber: salesInvoices.invoiceNumber,
          remainingAmount: salesInvoices.remainingAmount,
          createdAt: salesInvoices.createdAt,
        })
        .from(salesInvoices)
        .where(
          and(
            eq(salesInvoices.customerId, customerId),
            ne(salesInvoices.status, "cancelled")
          )
        )
        .orderBy(asc(salesInvoices.createdAt)),
      db
        .select({
          voucherNumber: receiptVouchers.voucherNumber,
          amount: receiptVouchers.amount,
          description: receiptVouchers.description,
          createdAt: receiptVouchers.createdAt,
        })
        .from(receiptVouchers)
        .where(eq(receiptVouchers.customerId, customerId))
        .orderBy(asc(receiptVouchers.createdAt)),
    ]);

    type RawEvent = {
      at: Date;
      reference: string;
      description: string;
      debitCents: bigint;
      creditCents: bigint;
    };

    const events: RawEvent[] = [];

    for (const inv of invoices) {
      const rem = toCents(inv.remainingAmount);
      if (rem > 0n) {
        events.push({
          at: inv.createdAt,
          reference: inv.invoiceNumber,
          description: `فاتورة مبيعات آجلة (${inv.invoiceNumber})`,
          debitCents: rem,
          creditCents: 0n,
        });
      }
    }

    for (const v of vouchers) {
      const amt = toCents(v.amount);
      if (amt > 0n) {
        events.push({
          at: v.createdAt,
          reference: v.voucherNumber,
          description: v.description || `سند قبض (${v.voucherNumber})`,
          debitCents: 0n,
          creditCents: amt,
        });
      }
    }

    events.sort((a, b) => a.at.getTime() - b.at.getTime());

    let runningBalanceCents = 0n;
    return events.map((ev) => {
      runningBalanceCents = runningBalanceCents + ev.debitCents - ev.creditCents;
      return {
        date: ev.at.toLocaleDateString("ar-EG"),
        reference: ev.reference,
        description: ev.description,
        debit: fromCents(ev.debitCents),
        credit: fromCents(ev.creditCents),
        balanceAfter: fromCents(runningBalanceCents),
      };
    });
  },

  createReceiptVoucher,
  createPaymentVoucher,
};
