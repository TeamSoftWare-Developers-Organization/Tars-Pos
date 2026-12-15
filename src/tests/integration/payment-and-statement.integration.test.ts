import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, like } from "drizzle-orm";
import { db, pool } from "../../db";
import {
  customers,
  journalEntries,
  paymentVouchers,
  receiptVouchers,
  salesInvoices,
  suppliers,
  treasuryAccounts,
  treasuryTransactions,
  warehouses,
} from "../../db/schema";
import { drizzleTreasuryCustomersAdapter } from "../../services/customer-statement.adapter";
import {
  createPaymentVoucher,
  createReceiptVoucher,
} from "../../services/treasury.service";

describe("createPaymentVoucher & كشف حساب العميل التراكمي — اختبار تكامل PostgreSQL", () => {
  let warehouseId: number;
  let supplierId: number;
  let customerId: number;

  before(async () => {
    const mainWh = await db.query.warehouses.findFirst({
      where: eq(warehouses.code, "WH_MAIN"),
    });
    assert.ok(mainWh, "يجب وجود المخزن الرئيسي WH_MAIN (شغّل db:seed أولاً)");
    warehouseId = mainWh.id;

    // تهيئة رصيد ابتدائي في خزينة الكاش (1000.00) وحساب البنك (500.00) لاختبار الصرف
    await db
      .update(treasuryAccounts)
      .set({ balance: "1000.00", updatedAt: new Date() })
      .where(eq(treasuryAccounts.code, "MAIN_CASH"));
    await db
      .update(treasuryAccounts)
      .set({ balance: "500.00", updatedAt: new Date() })
      .where(eq(treasuryAccounts.code, "MAIN_BANK"));

    const [sup] = await db
      .insert(suppliers)
      .values({ name: "TEST-مورد قطع غيار", currentBalance: "1200.00" })
      .returning();
    supplierId = sup.id;

    const [cust] = await db
      .insert(customers)
      .values({
        name: "TEST-عميل كشف حساب",
        creditLimit: "5000.00",
        currentDebt: "800.00",
      })
      .returning();
    customerId = cust.id;
  });

  after(async () => {
    await db.delete(journalEntries);
    await db.delete(paymentVouchers).where(like(paymentVouchers.voucherNumber, "TEST-PS-%"));
    await db.delete(receiptVouchers).where(like(receiptVouchers.voucherNumber, "TEST-PS-%"));
    await db.delete(treasuryTransactions);
    await db.delete(salesInvoices).where(like(salesInvoices.invoiceNumber, "TEST-PS-%"));
    await db.delete(customers).where(eq(customers.id, customerId));
    await db.delete(suppliers).where(eq(suppliers.id, supplierId));
    await db.update(treasuryAccounts).set({ balance: "0.00", updatedAt: new Date() });
    await pool.end();
  });

  it("1. createPaymentVoucher: يخصم من الخزينة والمورد ويرفض الصرف فوق الرصيد المتاح", async () => {
    // محاولة صرف 1500.00 من خزينة الكاش (المتاح 1000.00 فقط) -> يجب الرفض
    await assert.rejects(
      () =>
        createPaymentVoucher({
          voucherNumber: "TEST-PS-PV-OVER",
          purpose: "supplier_payment",
          supplierId,
          paymentMethodCode: "cash",
          amount: "1500.00",
        }),
      /غير كافٍ/
    );

    // صرف 400.00 من الكاش للمورد -> المتبقي في الكاش 600.00 وللمورد 800.00
    const pvCash = await createPaymentVoucher({
      voucherNumber: "TEST-PS-PV-01",
      purpose: "supplier_payment",
      supplierId,
      paymentMethodCode: "cash",
      amount: "400.00",
    });
    assert.equal(pvCash.treasuryBalanceAfter, "600.00");
    assert.equal(pvCash.updatedSupplierBalance, "800.00");

    // صرف 300.00 عبر تحويل بنكي برقم مرجع -> المتبقي في البنك 200.00 وللمورد 500.00
    const pvBank = await createPaymentVoucher({
      voucherNumber: "TEST-PS-PV-02",
      purpose: "supplier_payment",
      supplierId,
      paymentMethodCode: "bank_transfer",
      amount: "300.00",
      referenceNumber: "TEST-BANK-REF-99",
    });
    assert.equal(pvBank.treasuryBalanceAfter, "200.00");
    assert.equal(pvBank.updatedSupplierBalance, "500.00");
  });

  it("2. كشف حساب العميل التراكمي: يرتّب الفواتير الآجلة وسندات القبض زمنياً بدقة", async () => {
    const t1 = new Date("2026-12-15T08:00:00Z");
    const t2 = new Date("2026-12-15T09:00:00Z");
    const t3 = new Date("2026-12-15T10:00:00Z");

    // إدراج فاتورتين آجلتين بتاريخين متتابعين (500.00 ثم 300.00)
    await db.insert(salesInvoices).values([
      {
        invoiceNumber: "TEST-PS-INV-01",
        customerId,
        warehouseId,
        status: "credit",
        subtotal: "500.00",
        totalAmount: "500.00",
        paidAmount: "0.00",
        remainingAmount: "500.00",
        createdAt: t1,
      },
      {
        invoiceNumber: "TEST-PS-INV-02",
        customerId,
        warehouseId,
        status: "credit",
        subtotal: "300.00",
        totalAmount: "300.00",
        paidAmount: "0.00",
        remainingAmount: "300.00",
        createdAt: t3,
      },
    ]);

    // إصدار سند قبض 200.00 وضبط وقته في المنتصف (t2) ثم سند قبض 600.00 في النهاية
    const rv1 = await createReceiptVoucher({
      voucherNumber: "TEST-PS-RV-01",
      customerId,
      paymentMethodCode: "cash",
      amount: "200.00",
    });
    await db
      .update(receiptVouchers)
      .set({ createdAt: t2 })
      .where(eq(receiptVouchers.id, rv1.voucher.id));

    const rv2 = await createReceiptVoucher({
      voucherNumber: "TEST-PS-RV-02",
      customerId,
      paymentMethodCode: "bank_transfer",
      amount: "600.00",
      referenceNumber: "TEST-RV-BANK-88",
    });
    await db
      .update(receiptVouchers)
      .set({ createdAt: new Date("2026-12-15T11:00:00Z") })
      .where(eq(receiptVouchers.id, rv2.voucher.id));

    const lines = await drizzleTreasuryCustomersAdapter.loadCustomerStatement(customerId);
    assert.equal(lines.length, 4);

    // التسلسل الزمني المتوقع:
    // 1) فاتورة 500 مدين -> رصيد 500.00
    assert.equal(lines[0].reference, "TEST-PS-INV-01");
    assert.equal(lines[0].debit, "500.00");
    assert.equal(lines[0].balanceAfter, "500.00");

    // 2) سند قبض 200 دائن -> رصيد 300.00
    assert.equal(lines[1].reference, "TEST-PS-RV-01");
    assert.equal(lines[1].credit, "200.00");
    assert.equal(lines[1].balanceAfter, "300.00");

    // 3) فاتورة 300 مدين -> رصيد 600.00
    assert.equal(lines[2].reference, "TEST-PS-INV-02");
    assert.equal(lines[2].debit, "300.00");
    assert.equal(lines[2].balanceAfter, "600.00");

    // 4) سند قبض 600 دائن -> رصيد 0.00
    assert.equal(lines[3].reference, "TEST-PS-RV-02");
    assert.equal(lines[3].credit, "600.00");
    assert.equal(lines[3].balanceAfter, "0.00");
  });
});
