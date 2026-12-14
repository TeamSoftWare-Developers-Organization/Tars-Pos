import { eq } from "drizzle-orm";
import { db } from "../db";
import {
  customers,
  dailyClosings,
  journalEntries,
  journalEntryLines,
  paymentMethods,
  paymentVouchers,
  receiptVouchers,
  suppliers,
  treasuryAccounts,
  treasuryTransactions,
} from "../db/schema";
import {
  type DecimalInput,
  fromCents,
  generateReferenceCode,
  toCents,
} from "../utils/decimal";

export interface CreateReceiptVoucherInput {
  voucherNumber?: string;
  purpose?: "customer_debt" | "other";
  customerId?: number | null;
  paymentMethodCode: "cash" | "bank_transfer" | "card" | string;
  /** اختياري: في حال عدم تمريره تُستخدم الخزينة المرتبطة بطريقة الدفع تلقائياً */
  treasuryAccountId?: number;
  dailyClosingId?: number | null;
  amount: DecimalInput;
  referenceNumber?: string | null;
  description?: string | null;
  createdByUserId?: number | null;
}

export interface CreatePaymentVoucherInput {
  voucherNumber?: string;
  purpose: "supplier_payment" | "operating_expense" | "other";
  supplierId?: number | null;
  expenseCategory?: string | null;
  paymentMethodCode: "cash" | "bank_transfer" | "card" | string;
  /** اختياري: في حال عدم تمريره تُستخدم الخزينة المرتبطة بطريقة الدفع تلقائياً */
  treasuryAccountId?: number;
  dailyClosingId?: number | null;
  amount: DecimalInput;
  referenceNumber?: string | null;
  description?: string | null;
  createdByUserId?: number | null;
  /** السماح بسداد دفعة مقدمة للمورد تتخطى رصيده الحالي (افتراضياً false) */
  allowSupplierAdvance?: boolean;
}

export interface TreasuryTransferInput {
  fromTreasuryAccountId: number;
  toTreasuryAccountId: number;
  amount: DecimalInput;
  dailyClosingId?: number | null;
  referenceNumber?: string | null;
  description?: string | null;
  createdByUserId?: number | null;
}

/**
 * 1. سند قبض (Receipt Voucher):
 * تحصيل مديونيات العملاء أو إيرادات أخرى وتوجيه المبلغ إلى الخزينة المستهدفة
 * مع الفصل الصارم بين الكاش (cash_box) والتحويل البنكي/البطاقات (bank_account).
 */
export async function createReceiptVoucher(input: CreateReceiptVoucherInput) {
  const amountCents = toCents(input.amount);
  if (amountCents <= 0n) {
    throw new Error("مبلغ سند القبض يجب أن يكون أكبر من صفر.");
  }

  const purpose = input.purpose ?? (input.customerId ? "customer_debt" : "other");
  if (purpose === "customer_debt" && !input.customerId) {
    throw new Error("يجب تحديد العميل عند إصدار سند قبض لتحصيل مديونية عميل.");
  }

  const voucherNumber = input.voucherNumber?.trim() || generateReferenceCode("RV");
  const refNumber = input.referenceNumber?.trim() || null;

  return db.transaction(async (tx) => {
    // التحقق من الوردية المفتوحة إن وُجدت
    if (input.dailyClosingId) {
      const shift = await tx.query.dailyClosings.findFirst({
        where: eq(dailyClosings.id, input.dailyClosingId),
      });
      if (!shift || shift.status !== "open") {
        throw new Error("الوردية المحددة غير موجودة أو مغلقة.");
      }
    }

    // جلب طريقة الدفع والتحقق من متطلبات المرجع (فصل الكاش عن التحويل)
    const method = await tx.query.paymentMethods.findFirst({
      where: eq(paymentMethods.code, input.paymentMethodCode.trim()),
    });
    if (!method || !method.isActive) {
      throw new Error(`طريقة الدفع '${input.paymentMethodCode}' غير موجودة أو غير مفعّلة.`);
    }

    if (method.requiresReference && !refNumber) {
      throw new Error(
        `سند القبض عبر '${method.name}' يتطلب إدخال رقم مرجع التحويل أو الإيصال.`
      );
    }

    const targetTreasuryId = input.treasuryAccountId ?? method.treasuryAccountId;
    const treasury = await tx.query.treasuryAccounts.findFirst({
      where: eq(treasuryAccounts.id, targetTreasuryId),
    });
    if (!treasury || !treasury.isActive) {
      throw new Error("حساب الخزينة المستهدف غير موجود أو غير نشط.");
    }

    // حماية معمارية: منع خلط طريقة دفع كاش مع حساب بنكي أو العكس
    if (method.code === "cash" && treasury.type !== "cash_box") {
      throw new Error("لا يمكن توجيه مقبوضات الكاش النقدي إلى حساب غير خزينة الكاش (cash_box).");
    }
    if (method.code !== "cash" && treasury.type === "cash_box") {
      throw new Error(
        `لا يمكن توجيه مقبوضات '${method.name}' إلى خزينة الكاش النقدية؛ يجب توجيهها لحساب البنك/المحفظة.`
      );
    }

    let customerNameForMemo = "إيراد متنوع";
    let updatedCustomerDebt: string | null = null;

    if (input.customerId) {
      const customer = await tx.query.customers.findFirst({
        where: eq(customers.id, input.customerId),
      });
      if (!customer || !customer.isActive) {
        throw new Error("العميل المحدد غير موجود أو غير نشط.");
      }
      customerNameForMemo = customer.name;

      if (purpose === "customer_debt") {
        const currentDebtCents = toCents(customer.currentDebt);
        if (amountCents > currentDebtCents) {
          throw new Error(
            `مبلغ سند القبض (${fromCents(amountCents)}) يتجاوز إجمالي مديونية العميل '${customer.name}' الحالية (${fromCents(currentDebtCents)}).`
          );
        }
        const newDebtCents = currentDebtCents - amountCents;
        updatedCustomerDebt = fromCents(newDebtCents);

        await tx
          .update(customers)
          .set({ currentDebt: updatedCustomerDebt })
          .where(eq(customers.id, customer.id));
      }
    }

    // تحديث رصيد الخزينة المستهدفة
    const prevBalanceCents = toCents(treasury.balance);
    const newBalanceCents = prevBalanceCents + amountCents;

    await tx
      .update(treasuryAccounts)
      .set({
        balance: fromCents(newBalanceCents),
        updatedAt: new Date(),
      })
      .where(eq(treasuryAccounts.id, treasury.id));

    // إدراج سند القبض
    const [voucher] = await tx
      .insert(receiptVouchers)
      .values({
        voucherNumber,
        purpose,
        customerId: input.customerId ?? null,
        paymentMethodId: method.id,
        treasuryAccountId: treasury.id,
        dailyClosingId: input.dailyClosingId ?? null,
        amount: fromCents(amountCents),
        referenceNumber: refNumber,
        description:
          input.description ??
          `سند قبض (${method.name}) - ${customerNameForMemo}`,
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    // تسجيل حركة الخزينة
    await tx.insert(treasuryTransactions).values({
      treasuryAccountId: treasury.id,
      paymentMethodId: method.id,
      dailyClosingId: input.dailyClosingId ?? null,
      txType: "inflow",
      category: purpose === "customer_debt" ? "customer_payment" : "other_income",
      amount: fromCents(amountCents),
      balanceAfter: fromCents(newBalanceCents),
      referenceType: "receipt_voucher",
      referenceId: voucher.id,
      externalRefNumber: refNumber,
      description: voucher.description,
      createdByUserId: input.createdByUserId ?? null,
    });

    // القيد المحاسبي المزدوج (من حـ/ الخزينة أو البنك -> إلى حـ/ ذمم العملاء أو إيرادات أخرى)
    const entryNumber = generateReferenceCode("JE-RV");
    const treasuryAccCode = treasury.type === "cash_box" ? "1101" : "1102";
    const creditAccCode = purpose === "customer_debt" ? "1201" : "4201";
    const creditAccName =
      purpose === "customer_debt"
        ? `ذمم العملاء - ${customerNameForMemo}`
        : "إيرادات متنوعة أخرى";

    const [journal] = await tx
      .insert(journalEntries)
      .values({
        entryNumber,
        referenceType: "receipt_voucher",
        referenceId: voucher.id,
        description: `قيد سند قبض رقم ${voucherNumber}`,
        totalDebit: fromCents(amountCents),
        totalCredit: fromCents(amountCents),
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    await tx.insert(journalEntryLines).values([
      {
        journalEntryId: journal.id,
        accountCode: treasuryAccCode,
        accountName: treasury.name,
        debit: fromCents(amountCents),
        credit: "0.00",
        memo: voucher.description,
      },
      {
        journalEntryId: journal.id,
        accountCode: creditAccCode,
        accountName: creditAccName,
        debit: "0.00",
        credit: fromCents(amountCents),
        memo: voucher.description,
      },
    ]);

    return {
      voucher,
      treasuryAccountCode: treasury.code,
      treasuryBalanceAfter: fromCents(newBalanceCents),
      updatedCustomerDebt,
      journalEntryNumber: journal.entryNumber,
    };
  });
}

/**
 * 2. سند صرف (Payment Voucher):
 * سداد الموردين أو المصروفات التشغيلية مع التحقق الإلزامي من توفر الرصيد في الخزينة المستهدفة
 * وفصل مدفوعات الكاش عن التحويل البنكي.
 */
export async function createPaymentVoucher(input: CreatePaymentVoucherInput) {
  const amountCents = toCents(input.amount);
  if (amountCents <= 0n) {
    throw new Error("مبلغ سند الصرف يجب أن يكون أكبر من صفر.");
  }

  if (input.purpose === "supplier_payment" && !input.supplierId) {
    throw new Error("يجب تحديد المورد عند إصدار سند صرف لسداد مستحقات مورد.");
  }

  const voucherNumber = input.voucherNumber?.trim() || generateReferenceCode("PV");
  const refNumber = input.referenceNumber?.trim() || null;

  return db.transaction(async (tx) => {
    if (input.dailyClosingId) {
      const shift = await tx.query.dailyClosings.findFirst({
        where: eq(dailyClosings.id, input.dailyClosingId),
      });
      if (!shift || shift.status !== "open") {
        throw new Error("الوردية المحددة غير موجودة أو مغلقة.");
      }
    }

    const method = await tx.query.paymentMethods.findFirst({
      where: eq(paymentMethods.code, input.paymentMethodCode.trim()),
    });
    if (!method || !method.isActive) {
      throw new Error(`طريقة الدفع '${input.paymentMethodCode}' غير موجودة أو غير مفعّلة.`);
    }

    if (method.requiresReference && !refNumber) {
      throw new Error(
        `سند الصرف عبر '${method.name}' يتطلب إدخال رقم مرجع التحويل أو الإيصال.`
      );
    }

    const targetTreasuryId = input.treasuryAccountId ?? method.treasuryAccountId;
    const treasury = await tx.query.treasuryAccounts.findFirst({
      where: eq(treasuryAccounts.id, targetTreasuryId),
    });
    if (!treasury || !treasury.isActive) {
      throw new Error("حساب الخزينة المستهدف غير موجود أو غير نشط.");
    }

    if (method.code === "cash" && treasury.type !== "cash_box") {
      throw new Error("لا يمكن صرف الكاش النقدي إلا من خزينة كاش (cash_box).");
    }
    if (method.code !== "cash" && treasury.type === "cash_box") {
      throw new Error(
        `لا يمكن صرف '${method.name}' من خزينة الكاش النقدية؛ يجب الصرف من حساب البنك/المحفظة.`
      );
    }

    // التحقق الصارم من توفر الرصيد الكافي في الخزينة المستهدفة قبل الصرف
    const currentTreasuryCents = toCents(treasury.balance);
    if (currentTreasuryCents < amountCents) {
      throw new Error(
        `رصيد '${treasury.name}' غير كافٍ لإتمام سند الصرف: الرصيد المتاح (${fromCents(currentTreasuryCents)}) والمبلغ المطلوب (${fromCents(amountCents)}).`
      );
    }

    let payeeTitle = input.expenseCategory?.trim() || "مصروفات تشغيلية";
    let updatedSupplierBalance: string | null = null;

    if (input.supplierId) {
      const supplier = await tx.query.suppliers.findFirst({
        where: eq(suppliers.id, input.supplierId),
      });
      if (!supplier || !supplier.isActive) {
        throw new Error("المورد المحدد غير موجود أو غير نشط.");
      }
      payeeTitle = supplier.name;

      const currentSupplierCents = toCents(supplier.currentBalance);
      if (!input.allowSupplierAdvance && amountCents > currentSupplierCents) {
        throw new Error(
          `مبلغ السداد (${fromCents(amountCents)}) يتجاوز الرصيد المستحق للمورد '${supplier.name}' (${fromCents(currentSupplierCents)}).`
        );
      }

      const newSupplierCents = currentSupplierCents - amountCents;
      updatedSupplierBalance = fromCents(newSupplierCents);

      await tx
        .update(suppliers)
        .set({ currentBalance: updatedSupplierBalance })
        .where(eq(suppliers.id, supplier.id));
    }

    // خصم المبلغ من الخزينة المستهدفة
    const newTreasuryCents = currentTreasuryCents - amountCents;
    await tx
      .update(treasuryAccounts)
      .set({
        balance: fromCents(newTreasuryCents),
        updatedAt: new Date(),
      })
      .where(eq(treasuryAccounts.id, treasury.id));

    // إدراج سند الصرف
    const [voucher] = await tx
      .insert(paymentVouchers)
      .values({
        voucherNumber,
        purpose: input.purpose,
        supplierId: input.supplierId ?? null,
        expenseCategory: input.expenseCategory?.trim() || null,
        paymentMethodId: method.id,
        treasuryAccountId: treasury.id,
        dailyClosingId: input.dailyClosingId ?? null,
        amount: fromCents(amountCents),
        referenceNumber: refNumber,
        description:
          input.description ?? `سند صرف (${method.name}) - ${payeeTitle}`,
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    // تسجيل حركة الخزينة (تُقرأ مباشرةً أيضاً في حساب إغلاق اليومية في Rust عند الصرف من cash_box)
    await tx.insert(treasuryTransactions).values({
      treasuryAccountId: treasury.id,
      paymentMethodId: method.id,
      dailyClosingId: input.dailyClosingId ?? null,
      txType: "outflow",
      category:
        input.purpose === "supplier_payment" ? "supplier_payment" : "expense",
      amount: fromCents(amountCents),
      balanceAfter: fromCents(newTreasuryCents),
      referenceType: "payment_voucher",
      referenceId: voucher.id,
      externalRefNumber: refNumber,
      description: voucher.description,
      createdByUserId: input.createdByUserId ?? null,
    });

    // القيد المحاسبي المزدوج (من حـ/ الموردين أو المصروفات -> إلى حـ/ الخزينة أو البنك)
    const entryNumber = generateReferenceCode("JE-PV");
    const treasuryAccCode = treasury.type === "cash_box" ? "1101" : "1102";
    const debitAccCode =
      input.purpose === "supplier_payment" ? "2101" : "5201";
    const debitAccName =
      input.purpose === "supplier_payment"
        ? `ذمم الموردين - ${payeeTitle}`
        : `مصروفات تشغيلية - ${payeeTitle}`;

    const [journal] = await tx
      .insert(journalEntries)
      .values({
        entryNumber,
        referenceType: "payment_voucher",
        referenceId: voucher.id,
        description: `قيد سند صرف رقم ${voucherNumber}`,
        totalDebit: fromCents(amountCents),
        totalCredit: fromCents(amountCents),
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    await tx.insert(journalEntryLines).values([
      {
        journalEntryId: journal.id,
        accountCode: debitAccCode,
        accountName: debitAccName,
        debit: fromCents(amountCents),
        credit: "0.00",
        memo: voucher.description,
      },
      {
        journalEntryId: journal.id,
        accountCode: treasuryAccCode,
        accountName: treasury.name,
        debit: "0.00",
        credit: fromCents(amountCents),
        memo: voucher.description,
      },
    ]);

    return {
      voucher,
      treasuryAccountCode: treasury.code,
      treasuryBalanceAfter: fromCents(newTreasuryCents),
      updatedSupplierBalance,
      journalEntryNumber: journal.entryNumber,
    };
  });
}

/**
 * 3. التحويل الداخلي بين الخزائن (مثل إيداع كاش من الدرج في الحساب البنكي أو تغذية الدرج من البنك)
 */
export async function transferBetweenTreasuries(input: TreasuryTransferInput) {
  if (input.fromTreasuryAccountId === input.toTreasuryAccountId) {
    throw new Error("لا يمكن التحويل من وإلى نفس الخزينة.");
  }

  const amountCents = toCents(input.amount);
  if (amountCents <= 0n) {
    throw new Error("مبلغ التحويل بين الخزائن يجب أن يكون أكبر من صفر.");
  }

  return db.transaction(async (tx) => {
    const source = await tx.query.treasuryAccounts.findFirst({
      where: eq(treasuryAccounts.id, input.fromTreasuryAccountId),
    });
    const destination = await tx.query.treasuryAccounts.findFirst({
      where: eq(treasuryAccounts.id, input.toTreasuryAccountId),
    });

    if (!source || !source.isActive || !destination || !destination.isActive) {
      throw new Error("إحدى الخزينتين (المصدر أو الهدف) غير موجودة أو غير نشطة.");
    }

    const sourceBalanceCents = toCents(source.balance);
    if (sourceBalanceCents < amountCents) {
      throw new Error(
        `رصيد الخزينة المصدر '${source.name}' (${fromCents(sourceBalanceCents)}) غير كافٍ لتحويل مبلغ (${fromCents(amountCents)}).`
      );
    }

    const newSourceCents = sourceBalanceCents - amountCents;
    const newDestCents = toCents(destination.balance) + amountCents;

    await tx
      .update(treasuryAccounts)
      .set({ balance: fromCents(newSourceCents), updatedAt: new Date() })
      .where(eq(treasuryAccounts.id, source.id));

    await tx
      .update(treasuryAccounts)
      .set({ balance: fromCents(newDestCents), updatedAt: new Date() })
      .where(eq(treasuryAccounts.id, destination.id));

    const entryNumber = generateReferenceCode("JE-TRF");
    const desc =
      input.description ??
      `تحويل داخلي من '${source.name}' إلى '${destination.name}'`;

    const [journal] = await tx
      .insert(journalEntries)
      .values({
        entryNumber,
        referenceType: "treasury_transfer",
        referenceId: null,
        description: desc,
        totalDebit: fromCents(amountCents),
        totalCredit: fromCents(amountCents),
        createdByUserId: input.createdByUserId ?? null,
      })
      .returning();

    await tx.insert(treasuryTransactions).values([
      {
        treasuryAccountId: source.id,
        dailyClosingId: input.dailyClosingId ?? null,
        txType: "outflow",
        category: "transfer",
        amount: fromCents(amountCents),
        balanceAfter: fromCents(newSourceCents),
        referenceType: "journal_entry",
        referenceId: journal.id,
        externalRefNumber: input.referenceNumber?.trim() || null,
        description: desc,
        createdByUserId: input.createdByUserId ?? null,
      },
      {
        treasuryAccountId: destination.id,
        dailyClosingId: input.dailyClosingId ?? null,
        txType: "inflow",
        category: "transfer",
        amount: fromCents(amountCents),
        balanceAfter: fromCents(newDestCents),
        referenceType: "journal_entry",
        referenceId: journal.id,
        externalRefNumber: input.referenceNumber?.trim() || null,
        description: desc,
        createdByUserId: input.createdByUserId ?? null,
      },
    ]);

    await tx.insert(journalEntryLines).values([
      {
        journalEntryId: journal.id,
        accountCode: destination.type === "cash_box" ? "1101" : "1102",
        accountName: destination.name,
        debit: fromCents(amountCents),
        credit: "0.00",
        memo: desc,
      },
      {
        journalEntryId: journal.id,
        accountCode: source.type === "cash_box" ? "1101" : "1102",
        accountName: source.name,
        debit: "0.00",
        credit: fromCents(amountCents),
        memo: desc,
      },
    ]);

    return {
      fromTreasuryCode: source.code,
      fromBalanceAfter: fromCents(newSourceCents),
      toTreasuryCode: destination.code,
      toBalanceAfter: fromCents(newDestCents),
      journalEntryNumber: journal.entryNumber,
    };
  });
}

/**
 * 4. فتح وردية يومية جديدة (لربط المبيعات والسندات بها قبل استدعاء calculate_daily_closing في Rust)
 */
export async function openDailyShift(params?: {
  openedByUserId?: number | null;
  openingCashBalance?: DecimalInput;
  notes?: string | null;
}) {
  return db.transaction(async (tx) => {
    const existingOpen = await tx.query.dailyClosings.findFirst({
      where: eq(dailyClosings.status, "open"),
    });
    if (existingOpen) {
      throw new Error(
        `توجد وردية مفتوحة بالفعل برقم #${existingOpen.id}؛ يجب إغلاقها أولاً قبل فتح وردية جديدة.`
      );
    }

    let openingCents = 0n;
    if (params?.openingCashBalance !== undefined) {
      openingCents = toCents(params.openingCashBalance);
    } else {
      const mainCash = await tx.query.treasuryAccounts.findFirst({
        where: eq(treasuryAccounts.code, "MAIN_CASH"),
      });
      openingCents = mainCash ? toCents(mainCash.balance) : 0n;
    }

    const [shift] = await tx
      .insert(dailyClosings)
      .values({
        openedByUserId: params?.openedByUserId ?? null,
        status: "open",
        openingCashBalance: fromCents(openingCents),
        notes: params?.notes ?? null,
      })
      .returning();

    return shift;
  });
}

/**
 * 5. جلب ملخص أرصدة الخزينة مفصولاً بوضوح بين الكاش النقدي والحسابات البنكية/المحافظ
 */
export async function getTreasuryBalancesSummary() {
  const accounts = await db.query.treasuryAccounts.findMany({
    where: eq(treasuryAccounts.isActive, true),
  });

  let totalCashBoxesCents = 0n;
  let totalBankAndWalletsCents = 0n;

  for (const acc of accounts) {
    const bal = toCents(acc.balance);
    if (acc.type === "cash_box") {
      totalCashBoxesCents += bal;
    } else {
      totalBankAndWalletsCents += bal;
    }
  }

  return {
    accounts,
    totalCashBoxes: fromCents(totalCashBoxesCents),
    totalBankAndWallets: fromCents(totalBankAndWalletsCents),
    grandTotalLiquidity: fromCents(totalCashBoxesCents + totalBankAndWalletsCents),
  };
}
