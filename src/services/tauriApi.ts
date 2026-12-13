import { invoke } from "@tauri-apps/api/core";
import type {
  CreateCustomerReceiptRequest,
  CreateCustomerReceiptResult,
  CreateSalesInvoiceRequest,
  CreateSalesInvoiceResult,
  CustomerDebtDto,
  CustomerStatementEntryDto,
  DailyClosingSummary,
  OpenShiftDto,
  PosBootstrapData,
} from "../tauri-types";

const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

// مخزن محاكاة محلي عند التشغيل في المتصفح بدون Tauri
let mockShift: OpenShiftDto | null = {
  id: 1,
  openingCashBalance: "1000.00",
  status: "open",
  openedAt: new Date().toISOString(),
};
let mockCashSales = 0;
let mockBankSales = 0;
let mockCashReceipts = 0;
let mockBankReceipts = 0;

const mockProducts = [
  {
    id: 1,
    sku: "OIL-5W30-4L",
    name: "زيت محرك تخليقي 5W-30 (4 لتر)",
    productType: "oil",
    unit: "عبوة",
    costPrice: "500.00",
    sellingPrice: "700.00",
    stockQuantity: "24.000",
  },
  {
    id: 2,
    sku: "FLT-OEM-101",
    name: "فلتر زيت أصلي OEM",
    productType: "spare_part",
    unit: "قطعة",
    costPrice: "100.00",
    sellingPrice: "150.00",
    stockQuantity: "40.000",
  },
  {
    id: 3,
    sku: "BRK-PAD-220",
    name: "طقم تيل فرامل أمامي سيراميك",
    productType: "spare_part",
    unit: "طقم",
    costPrice: "650.00",
    sellingPrice: "900.00",
    stockQuantity: "12.000",
  },
  {
    id: 4,
    sku: "SRV-OIL-CHG",
    name: "خدمة تغيير زيت وفحص دوري",
    productType: "service",
    unit: "خدمة",
    costPrice: "0.00",
    sellingPrice: "120.00",
    stockQuantity: "999.000",
  },
];

let mockCustomers: CustomerDebtDto[] = [
  {
    id: 1,
    name: "ورشة النور لصيانة السيارات",
    phone: "01012345678",
    vehicleInfo: "عميل جملة / أسطول",
    creditLimit: "10000.00",
    currentDebt: "2500.00",
    availableCredit: "7500.00",
  },
  {
    id: 2,
    name: "أحمد محمود",
    phone: "01198765432",
    vehicleInfo: "تويوتا كورولا 2021",
    creditLimit: "3000.00",
    currentDebt: "850.00",
    availableCredit: "2150.00",
  },
];

const mockStatements: Record<number, CustomerStatementEntryDto[]> = {
  1: [
    {
      entryType: "invoice",
      referenceNumber: "INV-20261210001",
      createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      debit: "2500.00",
      credit: "0.00",
      paymentMethod: "credit",
      notes: "توريد زيوت وفلاتر",
    },
  ],
  2: [
    {
      entryType: "invoice",
      referenceNumber: "INV-20261211004",
      createdAt: new Date(Date.now() - 86400000).toISOString(),
      debit: "850.00",
      credit: "0.00",
      paymentMethod: "partial",
      notes: "تيل فرامل",
    },
  ],
};

export async function getPosBootstrapData(): Promise<PosBootstrapData> {
  if (isTauriRuntime()) {
    return invoke<PosBootstrapData>("get_pos_bootstrap_data");
  }
  return {
    openShift: mockShift,
    products: [...mockProducts],
    customers: mockCustomers.map((c) => ({ ...c })),
    defaultWarehouseId: 1,
  };
}

export async function openDailyShift(
  openingCashBalance: string
): Promise<OpenShiftDto> {
  if (isTauriRuntime()) {
    return invoke<OpenShiftDto>("open_daily_shift", { openingCashBalance });
  }
  mockShift = {
    id: (mockShift?.id ?? 0) + 1,
    openingCashBalance: Number(openingCashBalance || 0).toFixed(2),
    status: "open",
    openedAt: new Date().toISOString(),
  };
  mockCashSales = 0;
  mockBankSales = 0;
  mockCashReceipts = 0;
  mockBankReceipts = 0;
  return mockShift;
}

export async function createSalesInvoice(
  request: CreateSalesInvoiceRequest
): Promise<CreateSalesInvoiceResult> {
  if (isTauriRuntime()) {
    return invoke<CreateSalesInvoiceResult>("create_sales_invoice", { request });
  }
  if (!mockShift || mockShift.status !== "open") {
    throw new Error("لا توجد وردية مفتوحة حالياً.");
  }

  let total = 0;
  for (const item of request.items) {
    total += Number(item.quantity) * Number(item.unitPrice) - Number(item.discount ?? 0);
  }
  total = total - Number(request.discountAmount ?? 0) + Number(request.taxAmount ?? 0);

  let cash = 0;
  let bank = 0;
  let card = 0;
  for (const p of request.payments) {
    const amt = Number(p.amount);
    if (p.paymentMethodCode === "cash") cash += amt;
    if (p.paymentMethodCode === "bank_transfer") bank += amt;
    if (p.paymentMethodCode === "card") card += amt;
  }

  const paid = cash + bank + card;
  const credit = Math.max(0, total - paid);

  if (credit > 0) {
    const cust = mockCustomers.find((c) => c.id === request.customerId);
    if (!cust) throw new Error("يجب اختيار العميل للبيع الآجل.");
    const newDebt = Number(cust.currentDebt) + credit;
    if (newDebt > Number(cust.creditLimit)) {
      throw new Error("تجاوز حد الائتمان المسموح للعميل.");
    }
    cust.currentDebt = newDebt.toFixed(2);
    cust.availableCredit = Math.max(0, Number(cust.creditLimit) - newDebt).toFixed(2);
    mockStatements[cust.id] = [
      {
        entryType: "invoice",
        referenceNumber: `INV-${Date.now()}`,
        createdAt: new Date().toISOString(),
        debit: credit.toFixed(2),
        credit: "0.00",
        paymentMethod: paid > 0 ? "partial" : "credit",
        notes: request.notes ?? null,
      },
      ...(mockStatements[cust.id] ?? []),
    ];
  }

  mockCashSales += cash;
  mockBankSales += bank;

  return {
    invoiceId: Date.now(),
    invoiceNumber: `INV-${Date.now()}`,
    dailyClosingId: mockShift.id,
    journalEntryId: Date.now(),
    journalEntryNumber: `JE-INV-${Date.now()}`,
    status: credit === 0 ? "completed" : paid > 0 ? "partial" : "credit",
    totalAmount: total.toFixed(2),
    paidAmount: paid.toFixed(2),
    cashPaid: cash.toFixed(2),
    bankTransferPaid: bank.toFixed(2),
    cardPaid: card.toFixed(2),
    remainingCredit: credit.toFixed(2),
  };
}

export async function getCustomersWithDebts(
  onlyDebtors: boolean
): Promise<CustomerDebtDto[]> {
  if (isTauriRuntime()) {
    return invoke<CustomerDebtDto[]>("get_customers_with_debts", { onlyDebtors });
  }
  return mockCustomers.filter((c) => !onlyDebtors || Number(c.currentDebt) > 0);
}

export async function getCustomerStatement(
  customerId: number
): Promise<CustomerStatementEntryDto[]> {
  if (isTauriRuntime()) {
    return invoke<CustomerStatementEntryDto[]>("get_customer_statement", {
      customerId,
    });
  }
  return mockStatements[customerId] ?? [];
}

export async function createCustomerReceipt(
  request: CreateCustomerReceiptRequest
): Promise<CreateCustomerReceiptResult> {
  if (isTauriRuntime()) {
    return invoke<CreateCustomerReceiptResult>("create_customer_receipt", {
      request,
    });
  }
  if (!mockShift || mockShift.status !== "open") {
    throw new Error("لا توجد وردية مفتوحة حالياً.");
  }
  const cust = mockCustomers.find((c) => c.id === request.customerId);
  if (!cust) throw new Error("العميل غير موجود.");

  const amt = Number(request.amount);
  if (amt <= 0 || amt > Number(cust.currentDebt)) {
    throw new Error("مبلغ السند غير صالح أو يتجاوز المديونية.");
  }

  const newDebt = Number(cust.currentDebt) - amt;
  cust.currentDebt = newDebt.toFixed(2);
  cust.availableCredit = Math.max(0, Number(cust.creditLimit) - newDebt).toFixed(2);

  if (request.paymentMethodCode === "cash") mockCashReceipts += amt;
  else mockBankReceipts += amt;

  const receiptNumber = `REC-${Date.now()}`;
  mockStatements[cust.id] = [
    {
      entryType: "receipt",
      referenceNumber: receiptNumber,
      createdAt: new Date().toISOString(),
      debit: "0.00",
      credit: amt.toFixed(2),
      paymentMethod: request.paymentMethodCode,
      notes: request.notes ?? null,
    },
    ...(mockStatements[cust.id] ?? []),
  ];

  return {
    receiptId: Date.now(),
    receiptNumber,
    customerId: cust.id,
    dailyClosingId: mockShift.id,
    journalEntryId: Date.now(),
    amount: amt.toFixed(2),
    newCustomerDebt: cust.currentDebt,
    paymentMethodCode: request.paymentMethodCode,
  };
}

export async function calculateDailyClosing(
  dailyClosingId: number,
  actualCashCounted?: string
): Promise<DailyClosingSummary> {
  if (isTauriRuntime()) {
    return invoke<DailyClosingSummary>("calculate_daily_closing", {
      dailyClosingId,
      actualCashCounted: actualCashCounted ?? null,
    });
  }
  const opening = Number(mockShift?.openingCashBalance ?? 0);
  const expected = opening + mockCashSales + mockCashReceipts;
  const actual = actualCashCounted ? Number(actualCashCounted) : null;
  const diff = actual !== null ? actual - expected : null;
  const bankTotal = mockBankSales + mockBankReceipts;

  return {
    dailyClosingId,
    openingCashBalance: opening.toFixed(2),
    cashSalesInflow: mockCashSales.toFixed(2),
    cashReceiptsInflow: mockCashReceipts.toFixed(2),
    cashExpensesOutflow: "0.00",
    expectedCashInDrawer: expected.toFixed(2),
    actualCashCounted: actual !== null ? actual.toFixed(2) : null,
    cashDifference: diff !== null ? diff.toFixed(2) : null,
    bankTransferTotal: bankTotal.toFixed(2),
    bankReceiptsInflow: mockBankReceipts.toFixed(2),
    cardPaymentsTotal: "0.00",
    totalNonCash: bankTotal.toFixed(2),
    totalRevenueAllChannels: (mockCashSales + mockBankSales).toFixed(2),
    status: mockShift?.status ?? "closed",
  };
}

export async function closeDailyShift(
  dailyClosingId: number,
  actualCashCounted: string,
  notes?: string
): Promise<DailyClosingSummary> {
  if (isTauriRuntime()) {
    return invoke<DailyClosingSummary>("close_daily_shift", {
      dailyClosingId,
      actualCashCounted,
      closedByUserId: null,
      notes: notes ?? null,
    });
  }
  const summary = await calculateDailyClosing(dailyClosingId, actualCashCounted);
  if (mockShift) {
    mockShift = { ...mockShift, status: "closed" };
  }
  return { ...summary, status: "closed" };
}
