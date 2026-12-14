import { and, eq, inArray } from "drizzle-orm";
import { db } from "../db";
import {
  customers,
  dailyClosings,
  invoicePayments,
  journalEntries,
  journalEntryLines,
  paymentMethods,
  products,
  salesInvoiceItems,
  salesInvoices,
  stockMovements,
  treasuryAccounts,
  treasuryTransactions,
  warehouseStock,
} from "../db/schema";
import type {
  InvoiceAuditRequest,
  InvoicePaymentInput,
  RustVerifyInvoiceResult,
} from "../tauri-types";
import {
  type DecimalInput,
  fromCents,
  fromMillis,
  generateReferenceCode,
  multiplyQtyByPriceToCents,
  toCents,
  toMillis,
} from "../utils/decimal";

export interface SalesInvoiceLineInput {
  productId: number;
  productName?: string;
  quantity: DecimalInput;  // يدعم الكميات الكسرية للزيوت (مثلاً "4.500")
  unitCost: DecimalInput;  // سعر التكلفة وقت البيع
  unitPrice: DecimalInput; // سعر البيع للوحدة
  discount?: DecimalInput; // خصم السطر
}

export interface CreateSalesInvoiceInput {
  invoiceNumber?: string;
  customerId?: number | null;
  warehouseId: number;
  dailyClosingId?: number | null;
  createdByUserId?: number | null;
  discountAmount?: DecimalInput;
  taxAmount?: DecimalInput;
  notes?: string | null;
  items: SalesInvoiceLineInput[];
  payments: InvoicePaymentInput[];
}

export interface CreatedSalesInvoiceResult {
  invoice: typeof salesInvoices.$inferSelect;
  itemsCount: number;
  paymentsBreakdown: {
    cashPaid: string;
    bankTransferPaid: string;
    cardPaid: string;
    totalPaid: string;
    remainingCredit: string;
  };
  journalEntryNumber: string;
  /** التحذيرات غير المانعة القادمة من Rust (مثل اقتراب نسبة الآجل أو هامش الربح من 30%) لعرضها في الواجهة */
  warnings: string[];
}

/**
 * تجهيز حمولة الفاتورة لإرسالها إلى أمر Rust: invoke("verify_invoice", { request })
 * قبل استدعاء createSalesInvoice
 */
export async function buildRustInvoiceAuditPayload(
  input: CreateSalesInvoiceInput
): Promise<InvoiceAuditRequest> {
  let customerCurrentDebt: string | undefined;
  let customerCreditLimit: string | undefined;

  if (input.customerId) {
    const customer = await db.query.customers.findFirst({
      where: eq(customers.id, input.customerId),
    });
    if (customer) {
      customerCurrentDebt = String(customer.currentDebt);
      customerCreditLimit = String(customer.creditLimit);
    }
  }

  let subtotalCents = 0n;
  const mappedItems = input.items.map((item) => {
    const qtyMillis = toMillis(item.quantity);
    const priceCents = toCents(item.unitPrice);
    const costCents = toCents(item.unitCost);
    const lineDiscountCents = toCents(item.discount ?? "0.00");
    const netLineCents =
      multiplyQtyByPriceToCents(qtyMillis, priceCents) - lineDiscountCents;
    subtotalCents += netLineCents;

    return {
      productId: item.productId,
      productName: item.productName ?? `Product #${item.productId}`,
      quantity: fromMillis(qtyMillis),
      unitCost: fromCents(costCents),
      unitPrice: fromCents(priceCents),
      discount: fromCents(lineDiscountCents),
    };
  });

  const discountCents = toCents(input.discountAmount ?? "0.00");
  const taxCents = toCents(input.taxAmount ?? "0.00");
  const totalCents = subtotalCents - discountCents + taxCents;

  return {
    items: mappedItems,
    discountAmount: fromCents(discountCents),
    taxAmount: fromCents(taxCents),
    reportedTotalAmount: fromCents(totalCents),
    payments: input.payments.map((p) => ({
      paymentMethodCode: p.paymentMethodCode,
      amount: fromCents(toCents(p.amount)),
      referenceNumber: p.referenceNumber ?? null,
    })),
    customerCurrentDebt,
    customerCreditLimit,
  };
}

/**
 * تثبيت فاتورة المبيعات ذرياً في PostgreSQL بعد اجتياز تدقيق نواة Rust (verify_invoice).
 * يضمن:
 *  - رفض أي فاتورة لم تجتز تدقيق Rust (isValid === false أو وجود errors).
 *  - التطابق الرياضي التام بين بيانات الفاتورة وتقرير تدقيق Rust.
 *  - فصل مدفوعات الكاش (cash_box) عن التحويل البنكي والبطاقات (bank_account).
 *  - خصم المخزون وتسجيل الجرد المستمر (حركة بحركة) وتحديث مديونية العميل والقيد المحاسبي ضمن db.transaction.
 */
export async function createSalesInvoice(
  input: CreateSalesInvoiceInput,
  auditReport: RustVerifyInvoiceResult
): Promise<CreatedSalesInvoiceResult> {
  // 1. بوابة الحماية الأولى: التحقق من نتيجة تدقيق Rust الإلزامية
  if (!auditReport || !auditReport.isValid || auditReport.errors.length > 0) {
    const reasons =
      auditReport?.errors?.length > 0
        ? auditReport.errors.join(" | ")
        : "تقرير تدقيق الفاتورة من نواة Rust غير صالح.";
    throw new Error(`تم إيقاف إصدار الفاتورة لوجود أخطاء في التدقيق المالي: ${reasons}`);
  }

  if (!input.items || input.items.length === 0) {
    throw new Error("لا يمكن إنشاء فاتورة مبيعات بدون أصناف.");
  }

  // 2. إعادة الحساب محلياً بـ BigInt للتأكد من عدم تغيّر الحمولة بعد تدقيق Rust
  let computedSubtotalCents = 0n;
  let totalCogsCents = 0n;

  const preparedItems = input.items.map((item) => {
    const qtyMillis = toMillis(item.quantity);
    if (qtyMillis <= 0n) {
      throw new Error(`كمية الصنف رقم ${item.productId} يجب أن تكون أكبر من صفر.`);
    }
    const unitCostCents = toCents(item.unitCost);
    const unitPriceCents = toCents(item.unitPrice);
    const discountCents = toCents(item.discount ?? "0.00");

    const grossLineCents = multiplyQtyByPriceToCents(qtyMillis, unitPriceCents);
    const lineTotalCents = grossLineCents - discountCents;
    const lineCostCents = multiplyQtyByPriceToCents(qtyMillis, unitCostCents);

    computedSubtotalCents += lineTotalCents;
    totalCogsCents += lineCostCents;

    return {
      productId: item.productId,
      qtyMillis,
      unitCostCents,
      unitPriceCents,
      discountCents,
      lineTotalCents,
    };
  });

  const invoiceDiscountCents = toCents(input.discountAmount ?? "0.00");
  const taxCents = toCents(input.taxAmount ?? "0.00");
  const computedTotalCents = computedSubtotalCents - invoiceDiscountCents + taxCents;

  const rustSubtotalCents = toCents(auditReport.calculatedSubtotal);
  const rustTotalCents = toCents(auditReport.calculatedTotal);

  if (
    computedSubtotalCents !== rustSubtotalCents ||
    computedTotalCents !== rustTotalCents
  ) {
    throw new Error(
      `عدم تطابق أمني بين بيانات الفاتورة (${fromCents(computedTotalCents)}) ونتيجة تدقيق Rust المعتمدة (${fromCents(rustTotalCents)}). يرجى إعادة التدقيق.`
    );
  }

  const activePayments = input.payments
    .map((p) => ({
      paymentMethodCode: p.paymentMethodCode.trim(),
      amountCents: toCents(p.amount),
      referenceNumber: p.referenceNumber?.trim() || null,
    }))
    .filter((p) => p.amountCents > 0n);

  const computedPaidCents = activePayments.reduce((acc, p) => acc + p.amountCents, 0n);
  const rustPaidCents = toCents(auditReport.totalPaid);

  if (computedPaidCents !== rustPaidCents) {
    throw new Error(
      `عدم تطابق مجموع المدفوعات (${fromCents(computedPaidCents)}) مع نتيجة تدقيق Rust (${fromCents(rustPaidCents)}).`
    );
  }

  if (computedPaidCents > computedTotalCents) {
    throw new Error("إجمالي المدفوعات يتجاوز صافي قيمة الفاتورة.");
  }

  const remainingCents = computedTotalCents - computedPaidCents;

  if (remainingCents > 0n && !input.customerId) {
    throw new Error(
      "الفاتورة تحتوي على مبلغ آجل متبقٍ؛ يجب تحديد عميل مسجل لتسجيل المديونية عليه."
    );
  }

  const invoiceStatus =
    remainingCents === 0n
      ? "completed"
      : computedPaidCents > 0n
        ? "partial"
        : "credit";

  const invoiceNumber = input.invoiceNumber?.trim() || generateReferenceCode("INV");

  // 3. المعاملة الذرية الموحدة في PostgreSQL
  return db.transaction(async (tx) => {
    // أ) التحقق من الوردية المفتوحة إن وُجدت
    if (input.dailyClosingId) {
      const shift = await tx.query.dailyClosings.findFirst({
        where: eq(dailyClosings.id, input.dailyClosingId),
      });
      if (!shift) {
        throw new Error(`الوردية رقم ${input.dailyClosingId} غير موجودة.`);
      }
      if (shift.status !== "open") {
        throw new Error(
          `لا يمكن تسجيل فواتير جديدة على الوردية رقم ${input.dailyClosingId} لأنها مغلقة.`
        );
      }
    }

    // ب) التحقق من العميل وتحديث مديونيته عند وجود آجل
    if (input.customerId) {
      const customer = await tx.query.customers.findFirst({
        where: eq(customers.id, input.customerId),
      });
      if (!customer || !customer.isActive) {
        throw new Error("العميل المحدد غير موجود أو غير نشط.");
      }

      if (remainingCents > 0n) {
        const currentDebtCents = toCents(customer.currentDebt);
        const creditLimitCents = toCents(customer.creditLimit);
        const newDebtCents = currentDebtCents + remainingCents;

        if (creditLimitCents > 0n && newDebtCents > creditLimitCents) {
          throw new Error(
            `تجاوز سقف ائتمان العميل '${customer.name}': المديونية الجديدة (${fromCents(newDebtCents)}) تتخطى السقف المسموح (${fromCents(creditLimitCents)}).`
          );
        }

        await tx
          .update(customers)
          .set({ currentDebt: fromCents(newDebtCents) })
          .where(eq(customers.id, customer.id));
      }
    }

    // ج) إنشاء رأس فاتورة المبيعات
    const [createdInvoice] = await tx
      .insert(salesInvoices)
      .values({
        invoiceNumber,
        customerId: input.customerId ?? null,
        warehouseId: input.warehouseId,
        dailyClosingId: input.dailyClosingId ?? null,
        createdByUserId: input.createdByUserId ?? null,
        status: invoiceStatus,
        subtotal: fromCents(computedSubtotalCents),
        discountAmount: fromCents(invoiceDiscountCents),
        taxAmount: fromCents(taxCents),
        totalAmount: fromCents(computedTotalCents),
        paidAmount: fromCents(computedPaidCents),
        remainingAmount: fromCents(remainingCents),
        notes: input.notes ?? null,
      })
      .returning();

    // د) التحقق من المنتجات وخصم المخزون وتسجيل حركات الجرد المستمر (حركة بحركة)
    const productIds = [...new Set(preparedItems.map((i) => i.productId))];
    const dbProducts = await tx
      .select()
      .from(products)
      .where(inArray(products.id, productIds));
    const productMap = new Map(dbProducts.map((p) => [p.id, p]));

    for (const line of preparedItems) {
      const prod = productMap.get(line.productId);
      if (!prod || !prod.isActive) {
        throw new Error(`الصنف رقم ${line.productId} غير موجود أو موقوف.`);
      }

      await tx.insert(salesInvoiceItems).values({
        invoiceId: createdInvoice.id,
        productId: line.productId,
        quantity: fromMillis(line.qtyMillis),
        unitCost: fromCents(line.unitCostCents),
        unitPrice: fromCents(line.unitPriceCents),
        discount: fromCents(line.discountCents),
        lineTotal: fromCents(line.lineTotalCents),
      });

      // الأصناف الخدمية (مصنعية/غسيل/تغيير زيت) لا تُخصم كمخزون مادي
      if (prod.productType !== "service") {
        const stockRecord = await tx.query.warehouseStock.findFirst({
          where: and(
            eq(warehouseStock.warehouseId, input.warehouseId),
            eq(warehouseStock.productId, line.productId)
          ),
        });

        const availableMillis = stockRecord ? toMillis(stockRecord.quantity) : 0n;
        if (availableMillis < line.qtyMillis) {
          throw new Error(
            `رصيد المخزن غير كافٍ للصنف '${prod.name}': المتاح (${fromMillis(availableMillis)}) والمطلوب (${fromMillis(line.qtyMillis)}).`
          );
        }

        const remainingStockMillis = availableMillis - line.qtyMillis;

        await tx
          .update(warehouseStock)
          .set({
            quantity: fromMillis(remainingStockMillis),
            updatedAt: new Date(),
          })
          .where(eq(warehouseStock.id, stockRecord!.id));

        await tx.insert(stockMovements).values({
          warehouseId: input.warehouseId,
          productId: line.productId,
          movementType: "sale",
          quantityChange: fromMillis(-line.qtyMillis),
          quantityAfter: fromMillis(remainingStockMillis),
          referenceType: "sales_invoice",
          referenceId: createdInvoice.id,
          notes: `بيع بموجب فاتورة رقم ${invoiceNumber}`,
          createdByUserId: input.createdByUserId ?? null,
        });
      }
    }

    // هـ) معالجة المدفوعات المتعددة مع الفصل التام بين الكاش والتحويل البنكي والبطاقات
    const journalDebitTreasuryLines: {
      accountCode: string;
      accountName: string;
      debitCents: bigint;
      memo: string;
    }[] = [];

    if (activePayments.length > 0) {
      const methodCodes = [...new Set(activePayments.map((p) => p.paymentMethodCode))];
      const dbMethods = await tx
        .select()
        .from(paymentMethods)
        .where(inArray(paymentMethods.code, methodCodes));
      const methodMap = new Map(dbMethods.map((m) => [m.code, m]));

      for (const payment of activePayments) {
        const method = methodMap.get(payment.paymentMethodCode);
        if (!method || !method.isActive) {
          throw new Error(`طريقة الدفع '${payment.paymentMethodCode}' غير مفعّلة في النظام.`);
        }

        if (method.requiresReference && !payment.referenceNumber) {
          throw new Error(
            `طريقة الدفع '${method.name}' تتطلب إدخال رقم مرجع التحويل أو الإيصال.`
          );
        }

        // جلب الخزينة المرتبطة بطريقة الدفع (cash_box للكاش، bank_account للتحويل/البطاقة)
        const treasury = await tx.query.treasuryAccounts.findFirst({
          where: eq(treasuryAccounts.id, method.treasuryAccountId),
        });
        if (!treasury || !treasury.isActive) {
          throw new Error(
            `حساب الخزينة المرتبط بطريقة الدفع '${method.name}' غير موجود أو غير نشط.`
          );
        }

        const currentTreasuryCents = toCents(treasury.balance);
        const updatedTreasuryCents = currentTreasuryCents + payment.amountCents;

        await tx.insert(invoicePayments).values({
          salesInvoiceId: createdInvoice.id,
          paymentMethodId: method.id,
          treasuryAccountId: treasury.id,
          amount: fromCents(payment.amountCents),
          referenceNumber: payment.referenceNumber,
        });

        await tx
          .update(treasuryAccounts)
          .set({
            balance: fromCents(updatedTreasuryCents),
            updatedAt: new Date(),
          })
          .where(eq(treasuryAccounts.id, treasury.id));

        await tx.insert(treasuryTransactions).values({
          treasuryAccountId: treasury.id,
          paymentMethodId: method.id,
          dailyClosingId: input.dailyClosingId ?? null,
          txType: "inflow",
          category: "sales",
          amount: fromCents(payment.amountCents),
          balanceAfter: fromCents(updatedTreasuryCents),
          referenceType: "sales_invoice",
          referenceId: createdInvoice.id,
          externalRefNumber: payment.referenceNumber,
          description: `تحصيل فاتورة مبيعات ${invoiceNumber} (${method.name})`,
          createdByUserId: input.createdByUserId ?? null,
        });

        const accCode = treasury.type === "cash_box" ? "1101" : "1102";
        journalDebitTreasuryLines.push({
          accountCode: accCode,
          accountName: treasury.name,
          debitCents: payment.amountCents,
          memo: `تحصيل ${method.name} - فاتورة ${invoiceNumber}${
            payment.referenceNumber ? ` (مرجع: ${payment.referenceNumber})` : ""
          }`,
        });
      }
    }

    // و) تسجيل القيد المحاسبي المزدوج المتوازن للفاتورة وتكلفة البضاعة المباعة
    const entryNumber = generateReferenceCode("JE-SLS");
    const linesToInsert: {
      accountCode: string;
      accountName: string;
      debitCents: bigint;
      creditCents: bigint;
      memo: string;
    }[] = [];

    for (const tLine of journalDebitTreasuryLines) {
      linesToInsert.push({
        accountCode: tLine.accountCode,
        accountName: tLine.accountName,
        debitCents: tLine.debitCents,
        creditCents: 0n,
        memo: tLine.memo,
      });
    }

    if (remainingCents > 0n) {
      linesToInsert.push({
        accountCode: "1201",
        accountName: "ذمم العملاء (المدينون)",
        debitCents: remainingCents,
        creditCents: 0n,
        memo: `مبيعات آجلة - فاتورة ${invoiceNumber}`,
      });
    }

    const netSalesRevenueCents = computedSubtotalCents - invoiceDiscountCents;
    if (netSalesRevenueCents > 0n) {
      linesToInsert.push({
        accountCode: "4101",
        accountName: "صافي إيرادات مبيعات قطع الغيار والزيوت",
        debitCents: 0n,
        creditCents: netSalesRevenueCents,
        memo: `إيراد فاتورة مبيعات ${invoiceNumber}`,
      });
    }

    if (taxCents > 0n) {
      linesToInsert.push({
        accountCode: "2201",
        accountName: "ضريبة المبيعات المستحقة",
        debitCents: 0n,
        creditCents: taxCents,
        memo: `ضريبة فاتورة مبيعات ${invoiceNumber}`,
      });
    }

    if (totalCogsCents > 0n) {
      linesToInsert.push({
        accountCode: "5101",
        accountName: "تكلفة البضاعة المباعة (COGS)",
        debitCents: totalCogsCents,
        creditCents: 0n,
        memo: `تكلفة مبيعات الفاتورة ${invoiceNumber}`,
      });
      linesToInsert.push({
        accountCode: "1301",
        accountName: "مخزون قطع الغيار والزيوت",
        debitCents: 0n,
        creditCents: totalCogsCents,
        memo: `صرف مخزني للفاتورة ${invoiceNumber}`,
      });
    }

    const totalDebitCents = linesToInsert.reduce((s, l) => s + l.debitCents, 0n);
    const totalCreditCents = linesToInsert.reduce((s, l) => s + l.creditCents, 0n);

    if (totalDebitCents !== totalCreditCents) {
      throw new Error(
        `خطأ توازن محاسبي في القيد (${entryNumber}): المدين ${fromCents(totalDebitCents)} != الدائن ${fromCents(totalCreditCents)}`
      );
    }

    const [createdJournal] = await tx
      .insert(journalEntries)
      .values({
        entryNumber,
        referenceType: "sales_invoice",
        referenceId: createdInvoice.id,
        description: `قيد فاتورة مبيعات رقم ${invoiceNumber}`,
        totalDebit: fromCents(totalDebitCents),
        totalCredit: fromCents(totalCreditCents),
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    for (const jLine of linesToInsert) {
      await tx.insert(journalEntryLines).values({
        journalEntryId: createdJournal.id,
        accountCode: jLine.accountCode,
        accountName: jLine.accountName,
        debit: fromCents(jLine.debitCents),
        credit: fromCents(jLine.creditCents),
        memo: jLine.memo,
      });
    }

    return {
      invoice: createdInvoice,
      itemsCount: preparedItems.length,
      paymentsBreakdown: {
        cashPaid: auditReport.cashPaid,
        bankTransferPaid: auditReport.bankTransferPaid,
        cardPaid: auditReport.cardPaid,
        totalPaid: auditReport.totalPaid,
        remainingCredit: auditReport.remainingCredit,
      },
      journalEntryNumber: createdJournal.entryNumber,
      warnings: auditReport.warnings,
    };
  });
}
