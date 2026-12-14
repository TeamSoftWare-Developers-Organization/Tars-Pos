import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, like } from "drizzle-orm";
import { db, pool } from "../../db";
import {
  customers,
  dailyClosings,
  journalEntries,
  paymentVouchers,
  periodicInventories,
  products,
  purchaseInvoices,
  receiptVouchers,
  salesInvoices,
  stockMovements,
  suppliers,
  treasuryAccounts,
  treasuryTransactions,
  warehouseStock,
  warehouses,
} from "../../db/schema";
import {
  conductPeriodicInventory,
  createPurchaseInvoice,
} from "../../services/inventory.service";
import {
  buildRustInvoiceAuditPayload,
  createSalesInvoice,
} from "../../services/sales.service";
import {
  createPaymentVoucher,
  createReceiptVoucher,
  getTreasuryBalancesSummary,
} from "../../services/treasury.service";
import {
  fetchTodayTotals,
  saveDailyClosing,
} from "../../services/closing.service";
import type { RustVerifyInvoiceResult } from "../../tauri-types";

describe("Tars POS — اختبارات التكامل الشاملة على PostgreSQL (Drizzle ORM)", () => {
  let warehouseId: number;
  let supplierId: number;
  let customerId: number;
  let productId: number;
  let createdClosingId: number | null = null;

  before(async () => {
    const mainWh = await db.query.warehouses.findFirst({
      where: eq(warehouses.code, "WH_MAIN"),
    });
    assert.ok(mainWh, "يجب تشغيل seed.ts أولاً لوجود المخزن الرئيسي WH_MAIN");
    warehouseId = mainWh.id;

    // تصفير أرصدة الخزائن قبل الاختبار المعزول
    await db.update(treasuryAccounts).set({ balance: "0.00", updatedAt: new Date() });

    const [sup] = await db
      .insert(suppliers)
      .values({ name: "TEST-مورد زيوت تكاملي", currentBalance: "0.00" })
      .returning();
    supplierId = sup.id;

    const [cust] = await db
      .insert(customers)
      .values({
        name: "TEST-عميل ورشة تكاملي",
        creditLimit: "5000.00",
        currentDebt: "0.00",
      })
      .returning();
    customerId = cust.id;

    const [prod] = await db
      .insert(products)
      .values({
        sku: "TEST-OIL-INT-01",
        name: "TEST-زيت محرك 5W-30 تخليقي",
        productType: "oil",
        viscosityGrade: "5W-30",
        unit: "liter",
        costPrice: "200.00",
        sellingPrice: "300.00",
      })
      .returning();
    productId = prod.id;
  });

  after(async () => {
    // تنظيف كامل لكل البيانات الاختبارية (TEST-) وإعادة الخزائن لحالتها الأصلية
    if (createdClosingId) {
      await db.delete(dailyClosings).where(eq(dailyClosings.id, createdClosingId));
    }
    await db.delete(journalEntries);
    await db.delete(receiptVouchers).where(like(receiptVouchers.voucherNumber, "TEST-%"));
    await db.delete(paymentVouchers).where(like(paymentVouchers.voucherNumber, "TEST-%"));
    await db.delete(treasuryTransactions);
    await db.delete(salesInvoices).where(like(salesInvoices.invoiceNumber, "TEST-%"));
    await db.delete(purchaseInvoices).where(like(purchaseInvoices.invoiceNumber, "TEST-%"));
    await db.delete(periodicInventories).where(like(periodicInventories.notes, "TEST-%"));
    await db.delete(stockMovements).where(eq(stockMovements.productId, productId));
    await db.delete(warehouseStock).where(eq(warehouseStock.productId, productId));
    await db.delete(products).where(eq(products.id, productId));
    await db.delete(customers).where(eq(customers.id, customerId));
    await db.delete(suppliers).where(eq(suppliers.id, supplierId));
    await db.update(treasuryAccounts).set({ balance: "0.00", updatedAt: new Date() });
    await pool.end();
  });

  it("1. المخزون والمشتريات والجرد الدوري: توريد بضاعة وتسوية فرق الجرد الدوري", async () => {
    const pInv = await createPurchaseInvoice({
      invoiceNumber: "TEST-PINV-001",
      supplierId,
      warehouseId,
      paidAmount: 0,
      items: [{ productId, quantity: 10, unitCost: 200 }],
    });
    assert.equal(pInv.totalAmount, "2000.00");

    // جرد دوري بفرق -0.500 لتر (الفعلي 9.500 بدلاً من 10.000)
    const periodic = await conductPeriodicInventory({
      warehouseId,
      notes: "TEST-جرد دوري للتحقق من التسوية",
      items: [{ productId, actualQuantity: 9.5 }],
    });
    assert.equal(periodic.status, "completed");
    assert.equal(periodic.totalVarianceValue, "-100.00");

    const stock = await db.query.warehouseStock.findFirst({
      where: eq(warehouseStock.productId, productId),
    });
    assert.equal(stock?.quantity, "9.500");
  });

  it("2. المبيعات (createSalesInvoice): خصم المخزون وفصل الكاش عن التحويل وتسجيل الآجل", async () => {
    const salesInput = {
      invoiceNumber: "TEST-SINV-001",
      customerId,
      warehouseId,
      discountAmount: "0.00",
      taxAmount: "0.00",
      items: [
        {
          productId,
          productName: "TEST-زيت محرك 5W-30 تخليقي",
          quantity: "4.500", // 4.5 * 300 = 1350.00
          unitCost: "200.00",
          unitPrice: "300.00",
        },
      ],
      payments: [
        { paymentMethodCode: "cash", amount: "600.00" },
        {
          paymentMethodCode: "bank_transfer",
          amount: "450.00",
          referenceNumber: "TEST-INSTA-101",
        },
      ],
    };

    const payload = await buildRustInvoiceAuditPayload(salesInput);
    assert.equal(payload.reportedTotalAmount, "1350.00");

    const rustVerified: RustVerifyInvoiceResult = {
      isValid: true,
      calculatedSubtotal: "1350.00",
      calculatedTotal: "1350.00",
      cashPaid: "600.00",
      bankTransferPaid: "450.00",
      cardPaid: "0.00",
      totalPaid: "1050.00",
      remainingCredit: "300.00",
      overallMarginPercent: "50.00",
      targetMarginPercent: "30.00",
      creditRatioPercent: "22.22",
      maxCreditRatioPercent: "30.00",
      errors: [],
      warnings: [],
    };

    const res = await createSalesInvoice(salesInput, rustVerified);
    assert.equal(res.invoice.status, "partial");
    assert.equal(res.invoice.remainingAmount, "300.00");

    // الرصيد المتبقي في المخزن: 9.500 - 4.500 = 5.000
    const stock = await db.query.warehouseStock.findFirst({
      where: eq(warehouseStock.productId, productId),
    });
    assert.equal(stock?.quantity, "5.000");

    // التحقق من فصل الكاش (600) عن التحويل البنكي (450)
    const summary = await getTreasuryBalancesSummary();
    assert.equal(summary.totalCashBoxes, "600.00");
    assert.equal(summary.totalBankAndWallets, "450.00");
  });

  it("3. الخزينة والسندات: تحصيل دين العميل وسداد المورد مع حماية الرصيد", async () => {
    const rv = await createReceiptVoucher({
      voucherNumber: "TEST-RV-001",
      customerId,
      paymentMethodCode: "bank_transfer",
      amount: "300.00",
      referenceNumber: "TEST-DEBT-202",
    });
    assert.equal(rv.updatedCustomerDebt, "0.00");
    assert.equal(rv.treasuryBalanceAfter, "750.00");

    // منع الصرف فوق الرصيد المتاح في خزينة الكاش (المتاح 600 فقط)
    await assert.rejects(
      () =>
        createPaymentVoucher({
          voucherNumber: "TEST-PV-FAIL",
          purpose: "supplier_payment",
          supplierId,
          paymentMethodCode: "cash",
          amount: "700.00",
        }),
      /غير كافٍ/
    );

    const pv = await createPaymentVoucher({
      voucherNumber: "TEST-PV-001",
      purpose: "supplier_payment",
      supplierId,
      paymentMethodCode: "cash",
      amount: "500.00",
    });
    assert.equal(pv.treasuryBalanceAfter, "100.00");
    assert.equal(pv.updatedSupplierBalance, "1500.00");
  });

  it("4. إغلاق اليومية المباشر (fetchTodayTotals / saveDailyClosing): حفظ الفروقات الثلاثة ذرياً", async () => {
    const totals = await fetchTodayTotals();
    assert.equal(totals.cashIn, "600.00");
    assert.equal(totals.expectedTransfer, "450.00");
    assert.equal(totals.expectedCredit, "300.00");
    assert.equal(totals.cashOut, "500.00");

    const saved = await saveDailyClosing({
      openingCash: totals.openingCash,
      cashOut: totals.cashOut,
      totalSales: totals.totalSales,
      notes: "TEST-إغلاق يومية تكاملي",
      variances: {
        expectedCash: totals.expectedCash,
        actualCash: totals.expectedCash,
        cashVariance: "0.00",
        expectedTransfer: totals.expectedTransfer,
        actualTransfer: totals.expectedTransfer,
        transferVariance: "0.00",
        expectedCredit: totals.expectedCredit,
        actualCredit: totals.expectedCredit,
        creditVariance: "0.00",
        hasAnyVariance: false,
      },
    });

    createdClosingId = saved.closing.id;
    assert.equal(saved.closing.status, "closed");
    assert.equal(saved.closing.cashDifference, "0.00");
    assert.equal(saved.closing.transferVariance, "0.00");
    assert.equal(saved.closing.creditVariance, "0.00");
  });
});
