import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  BackupLogDto,
  BackupProfileDto,
  BackupResult,
  CreateCustomerReceiptRequest,
  CreateCustomerReceiptResult,
  CreateCustomerRequest,
  CreatePurchaseCreditInvoiceRequest,
  CreatePurchaseCreditInvoiceResult,
  CreatePurchaseReturnRequest,
  CreatePurchaseReturnResult,
  CreateSalesInvoiceRequest,
  CreateSalesInvoiceResult,
  CreateSalesReturnRequest,
  CreateSalesReturnResult,
  CreateTransportExpenseRequest,
  CustomerDebtDto,
  CustomerStatementEntryDto,
  DailyClosingSummary,
  DamagedInventoryDto,
  OpenShiftDto,
  OperationsLogsDto,
  PosBootstrapData,
  RecordDamagedInventoryRequest,
  ReturnsBootstrapData,
  SalesArchiveFilter,
  SalesArchiveResponse,
  SalesInvoiceDetailsDto,
  SaveBackupProfileRequest,
  TransportExpenseDto,
  UpdateCustomerRequest,
  UpdateCheckResult,
  GitUpdateSummary,
  UpdateProgressPayload,
  ResetAllDataResult,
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
    barcode: "6221001000011",
    name: "زيت محرك تخليقي 5W-30 (4 لتر)",
    productType: "oil",
    unit: "عبوة",
    costPrice: "500.00",
    sellingPrice: "700.00",
    unitsPerBox: "4.000",
    boxSellingPrice: "2700.00",
    minStockAlert: "10.00",
    stockQuantity: "24.000",
  },
  {
    id: 2,
    sku: "FLT-OEM-101",
    barcode: "6221001000028",
    name: "فلتر زيت أصلي OEM",
    productType: "spare_part",
    unit: "قطعة",
    costPrice: "100.00",
    sellingPrice: "150.00",
    unitsPerBox: "12.000",
    boxSellingPrice: "1680.00",
    minStockAlert: "8.00",
    stockQuantity: "6.000",
  },
  {
    id: 3,
    sku: "BRK-PAD-220",
    barcode: "6221001000035",
    name: "طقم تيل فرامل أمامي سيراميك",
    productType: "spare_part",
    unit: "طقم",
    costPrice: "650.00",
    sellingPrice: "900.00",
    unitsPerBox: "6.000",
    boxSellingPrice: "5100.00",
    minStockAlert: "5.00",
    stockQuantity: "0.000",
  },
  {
    id: 4,
    sku: "SRV-OIL-CHG",
    barcode: "6221001000042",
    name: "خدمة تغيير زيت وفحص دوري",
    productType: "service",
    unit: "خدمة",
    costPrice: "0.00",
    sellingPrice: "120.00",
    unitsPerBox: "1.000",
    boxSellingPrice: null,
    minStockAlert: "0.00",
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
    categories: [],
    customers: mockCustomers.map((c) => ({ ...c })),
    defaultWarehouseId: 1,
    nextInvoiceNumber: "INV-0001",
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
    mockShift = {
      id: Date.now(),
      openingCashBalance: "0.00",
      status: "open",
      openedAt: new Date().toISOString(),
    };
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

export async function createCustomer(
  request: CreateCustomerRequest
): Promise<CustomerDebtDto> {
  if (isTauriRuntime()) {
    return invoke<CustomerDebtDto>("create_customer", { request });
  }
  const created: CustomerDebtDto = {
    id: Date.now(),
    name: request.name,
    phone: request.phone ?? null,
    address: request.address ?? null,
    vehicleInfo: request.vehicleInfo ?? null,
    creditLimit: Number(request.creditLimit || 0).toFixed(3),
    currentDebt: "0.000",
    availableCredit: Number(request.creditLimit || 0).toFixed(3),
    notes: request.notes ?? null,
    createdAt: new Date().toISOString(),
  };
  mockCustomers = [created, ...mockCustomers];
  return created;
}

export async function updateCustomer(
  request: UpdateCustomerRequest
): Promise<CustomerDebtDto> {
  if (isTauriRuntime()) {
    return invoke<CustomerDebtDto>("update_customer", { request });
  }
  let updated: CustomerDebtDto | null = null;
  mockCustomers = mockCustomers.map((c) => {
    if (c.id !== request.id) return c;
    const lim = Number(request.creditLimit || 0);
    const debt = Number(c.currentDebt);
    updated = {
      ...c,
      name: request.name,
      phone: request.phone ?? null,
      address: request.address ?? null,
      vehicleInfo: request.vehicleInfo ?? null,
      creditLimit: lim.toFixed(3),
      availableCredit: Math.max(0, lim - debt).toFixed(3),
      notes: request.notes ?? null,
    };
    return updated;
  });
  if (!updated) throw new Error("العميل غير موجود.");
  return updated;
}

export async function archiveCustomer(customerId: number): Promise<boolean> {
  if (isTauriRuntime()) {
    return invoke<boolean>("archive_customer", { customerId });
  }
  mockCustomers = mockCustomers.filter((c) => c.id !== customerId);
  return true;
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
    mockShift = {
      id: Date.now(),
      openingCashBalance: "0.00",
      status: "open",
      openedAt: new Date().toISOString(),
    };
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
    transportExpensesCash: "0.00",
    salesReturnsCash: "0.00",
    salesReturnsBank: "0.00",
    expectedCashInDrawer: expected.toFixed(2),
    actualCashCounted: actual !== null ? actual.toFixed(2) : null,
    cashDifference: diff !== null ? diff.toFixed(2) : null,
    bankTransferTotal: bankTotal.toFixed(2),
    bankReceiptsInflow: mockBankReceipts.toFixed(2),
    cardPaymentsTotal: "0.00",
    totalNonCash: bankTotal.toFixed(2),
    totalRevenueAllChannels: (mockCashSales + mockBankSales).toFixed(2),
    status: mockShift?.status ?? "closed",
    openedAt: mockShift?.openedAt ?? null,
    closedAt: mockShift?.status === "closed" ? new Date().toISOString() : null,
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
  return { ...summary, status: "closed", closedAt: new Date().toISOString() };
}

export async function getDailyClosingHistory(): Promise<DailyClosingSummary[]> {
  if (isTauriRuntime()) {
    return invoke<DailyClosingSummary[]>("get_daily_closing_history");
  }
  return [await calculateDailyClosing(mockShift?.id ?? 1)];
}

let mockReturns: ReturnsBootstrapData["recentReturns"] = [];
let mockBackupProfiles: BackupProfileDto[] = [
  {
    id: 1,
    name: "قاعدة بيانات النظام الرئيسية (PostgreSQL)",
    dbType: "postgresql",
    host: "localhost",
    port: 5432,
    databaseName: "tars_pos_db",
    username: "postgres",
    sqliteFilePath: null,
    backupDir: "./backups",
    isDefault: true,
    lastBackupAt: null,
    lastStatus: null,
  },
];
let mockBackupLogs: BackupLogDto[] = [];

export async function getReturnsBootstrapData(): Promise<ReturnsBootstrapData> {
  if (isTauriRuntime()) {
    return invoke<ReturnsBootstrapData>("get_returns_bootstrap_data");
  }
  return {
    salesInvoices: [],
    purchaseInvoices: [],
    suppliers: [
      { id: 1, name: "شركة النصر لقطع الغيار والزيوت", currentBalance: "12000.00" },
    ],
    recentReturns: [...mockReturns],
  };
}

export async function createSalesReturn(
  request: CreateSalesReturnRequest
): Promise<CreateSalesReturnResult> {
  if (isTauriRuntime()) {
    return invoke<CreateSalesReturnResult>("create_sales_return", { request });
  }
  if (!mockShift || mockShift.status !== "open") {
    mockShift = {
      id: Date.now(),
      openingCashBalance: "0.00",
      status: "open",
      openedAt: new Date().toISOString(),
    };
  }
  const total = request.items.reduce(
    (sum, i) => sum + Number(i.quantity) * Number(i.unitPrice),
    0
  );
  const returnNumber = `SRET-${Date.now()}`;
  mockReturns = [
    {
      id: Date.now(),
      returnNumber,
      returnType: "sales",
      partyName: "عميل",
      method: request.refundMethod,
      totalAmount: total.toFixed(2),
      createdAt: new Date().toISOString(),
      notes: request.notes ?? null,
    },
    ...mockReturns,
  ];
  return {
    returnId: Date.now(),
    returnNumber,
    dailyClosingId: mockShift.id,
    journalEntryId: Date.now(),
    totalAmount: total.toFixed(2),
    refundMethod: request.refundMethod,
  };
}

export async function createPurchaseReturn(
  request: CreatePurchaseReturnRequest
): Promise<CreatePurchaseReturnResult> {
  if (isTauriRuntime()) {
    return invoke<CreatePurchaseReturnResult>("create_purchase_return", { request });
  }
  const total = request.items.reduce(
    (sum, i) => sum + Number(i.quantity) * Number(i.unitPrice),
    0
  );
  const returnNumber = `PRET-${Date.now()}`;
  mockReturns = [
    {
      id: Date.now(),
      returnNumber,
      returnType: "purchase",
      partyName: "مورد",
      method: request.settlementMethod,
      totalAmount: total.toFixed(2),
      createdAt: new Date().toISOString(),
      notes: request.notes ?? null,
    },
    ...mockReturns,
  ];
  return {
    returnId: Date.now(),
    returnNumber,
    journalEntryId: Date.now(),
    totalAmount: total.toFixed(2),
    settlementMethod: request.settlementMethod,
  };
}

export async function listBackupProfiles(): Promise<BackupProfileDto[]> {
  if (isTauriRuntime()) {
    return invoke<BackupProfileDto[]>("list_backup_profiles");
  }
  return [...mockBackupProfiles];
}

export async function saveBackupProfile(
  request: SaveBackupProfileRequest
): Promise<BackupProfileDto> {
  if (isTauriRuntime()) {
    return invoke<BackupProfileDto>("save_backup_profile", { request });
  }
  const profile: BackupProfileDto = {
    id: request.id ?? Date.now(),
    name: request.name,
    dbType: request.dbType,
    host: request.host ?? null,
    port: request.port ?? null,
    databaseName: request.databaseName ?? null,
    username: request.username ?? null,
    sqliteFilePath: request.sqliteFilePath ?? null,
    backupDir: request.backupDir || "./backups",
    isDefault: request.isDefault,
    lastBackupAt: null,
    lastStatus: null,
  };
  if (request.id) {
    mockBackupProfiles = mockBackupProfiles.map((p) =>
      p.id === request.id ? profile : p
    );
  } else {
    mockBackupProfiles = [...mockBackupProfiles, profile];
  }
  return profile;
}

export async function deleteBackupProfile(profileId: number): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("delete_backup_profile", { profileId });
  }
  mockBackupProfiles = mockBackupProfiles.filter((p) => p.id !== profileId);
}

export async function runProfileBackup(profileId: number): Promise<BackupResult> {
  if (isTauriRuntime()) {
    return invoke<BackupResult>("run_profile_backup", { profileId });
  }
  const now = new Date().toISOString();
  const res: BackupResult = {
    success: true,
    filePath: `./backups/backup_${profileId}_${Date.now()}.sql`,
    fileSizeBytes: 24576,
    createdAt: now,
    message: "تم إنشاء النسخة الاحتياطية بنجاح (محاكاة المتصفح).",
  };
  mockBackupLogs = [
    {
      id: Date.now(),
      filePath: res.filePath,
      fileSizeBytes: res.fileSizeBytes,
      status: "success",
      engine: "pg_dump",
      message: res.message,
      createdAt: now,
    },
    ...mockBackupLogs,
  ];
  return res;
}

export async function getBackupLogs(): Promise<BackupLogDto[]> {
  if (isTauriRuntime()) {
    return invoke<BackupLogDto[]>("get_backup_logs");
  }
  return [...mockBackupLogs];
}

let mockTransportExpenses: TransportExpenseDto[] = [];
let mockDamagedRecords: DamagedInventoryDto[] = [];

export async function createTransportExpense(
  request: CreateTransportExpenseRequest
): Promise<TransportExpenseDto> {
  if (isTauriRuntime()) {
    return invoke<TransportExpenseDto>("create_transport_expense", { request });
  }
  const dto: TransportExpenseDto = {
    id: Date.now(),
    expenseNumber: `TRN-${Date.now()}`,
    paymentMethodCode: request.paymentMethodCode,
    amount: Number(request.amount).toFixed(2),
    carrierName: request.carrierName ?? null,
    referenceNumber: request.referenceNumber ?? null,
    notes: request.notes ?? null,
    createdAt: new Date().toISOString(),
  };
  mockTransportExpenses = [dto, ...mockTransportExpenses];
  return dto;
}

export async function createPurchaseCreditInvoice(
  request: CreatePurchaseCreditInvoiceRequest
): Promise<CreatePurchaseCreditInvoiceResult> {
  if (isTauriRuntime()) {
    return invoke<CreatePurchaseCreditInvoiceResult>(
      "create_purchase_credit_invoice",
      { request }
    );
  }
  const total = request.items.reduce(
    (s, i) => s + Number(i.quantity) * Number(i.unitCost),
    0
  );
  const paid = Number(request.paidAmount ?? 0);
  const rem = Math.max(0, total - paid);
  return {
    invoiceId: Date.now(),
    invoiceNumber: `PINV-${Date.now()}`,
    status: rem === 0 ? "completed" : paid > 0 ? "partial" : "credit",
    totalAmount: total.toFixed(2),
    paidAmount: paid.toFixed(2),
    remainingAmount: rem.toFixed(2),
    journalEntryId: Date.now(),
  };
}

export async function recordDamagedInventory(
  request: RecordDamagedInventoryRequest
): Promise<DamagedInventoryDto> {
  if (isTauriRuntime()) {
    return invoke<DamagedInventoryDto>("record_damaged_inventory", { request });
  }
  const prod = mockProducts.find((p) => p.id === request.productId);
  const cost = Number(prod?.costPrice ?? 0);
  const qty = Number(request.quantity);
  const dto: DamagedInventoryDto = {
    id: Date.now(),
    recordNumber: `DMG-${Date.now()}`,
    productId: request.productId,
    productName: prod?.name ?? "صنف",
    quantity: qty.toFixed(3),
    unitCost: cost.toFixed(2),
    totalLoss: (qty * cost).toFixed(2),
    reason: request.reason,
    damagedAt: new Date().toISOString(),
  };
  mockDamagedRecords = [dto, ...mockDamagedRecords];
  return dto;
}

export async function getSalesInvoicesArchive(
  filter: SalesArchiveFilter
): Promise<SalesArchiveResponse> {
  if (isTauriRuntime()) {
    return invoke<SalesArchiveResponse>("get_sales_invoices_archive", {
      filter,
    });
  }
  return {
    items: [],
    totalCount: 0,
    page: filter.page ?? 1,
    pageSize: filter.pageSize ?? 10,
  };
}

export async function getSalesInvoiceDetails(
  invoiceId: number
): Promise<SalesInvoiceDetailsDto> {
  if (isTauriRuntime()) {
    return invoke<SalesInvoiceDetailsDto>("get_sales_invoice_details", {
      invoiceId,
    });
  }
  throw new Error("غير متاح في وضع المحاكاة.");
}

export async function getOperationsLogs(): Promise<OperationsLogsDto> {
  if (isTauriRuntime()) {
    return invoke<OperationsLogsDto>("get_operations_logs");
  }
  return {
    transportExpenses: [...mockTransportExpenses],
    damagedRecords: [...mockDamagedRecords],
  };
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (isTauriRuntime()) {
    return invoke<UpdateCheckResult>("check_for_updates");
  }
  return {
    currentVersion: "1.0.16",
    updateAvailable: false,
    latestVersion: null,
    date: null,
    notes: null,
    repoUrl: "https://github.com/TeamSoftWare-Developers-Organization/Tars-Pos/releases",
  };
}

export async function checkGitUpdates(): Promise<GitUpdateSummary> {
  if (isTauriRuntime()) {
    return invoke<GitUpdateSummary>("check_git_updates");
  }
  return {
    status: "محدّث",
    updateAvailable: false,
    pendingCount: 0,
    latestRef: null,
    branch: "origin/main",
    summary: "لا توجد تحديثات معلّقة على الفرع البعيد origin/main.",
    commits: [],
  };
}

export async function downloadAndInstallUpdate(
  autoRestart = false
): Promise<string> {
  if (isTauriRuntime()) {
    return invoke<string>("download_and_install_update", {
      autoRestart,
    });
  }
  throw new Error("تثبيت التحديثات التلقائي متاح فقط داخل تطبيق سطح المكتب Tauri.");
}

export async function restartApp(): Promise<void> {
  if (isTauriRuntime()) {
    return invoke<void>("restart_app");
  }
  window.location.reload();
}

export async function onUpdateProgress(
  handler: (payload: UpdateProgressPayload) => void
): Promise<() => void> {
  if (isTauriRuntime()) {
    return listen<UpdateProgressPayload>("updater://progress", (event) => {
      handler(event.payload);
    });
  }
  return () => {};
}

export async function resetAllOperationalData(
  adminSecret: string
): Promise<ResetAllDataResult> {
  if (isTauriRuntime()) {
    return invoke<ResetAllDataResult>("reset_all_operational_data", {
      adminSecret,
    });
  }
  throw new Error("حذف جميع البيانات متاح فقط داخل تطبيق سطح المكتب Tauri.");
}

export interface TauriUserDto {
  id: number;
  username: string;
  fullName: string;
  role: string;
  isActive: boolean;
  permissions?: string[];
}

export interface TauriUserAuditLogDto {
  id: number;
  userId: number | null;
  username: string;
  action: string;
  details: string | null;
  createdAt: string;
}

export async function listUsers(): Promise<TauriUserDto[]> {
  if (isTauriRuntime()) {
    return invoke<TauriUserDto[]>("list_users");
  }
  return [
    {
      id: 1,
      username: "admin",
      fullName: "مدير النظام",
      role: "admin",
      isActive: true,
    },
  ];
}

export async function createUserAccountApi(
  input: {
    username: string;
    fullName: string;
    password: string;
    role: string;
    permissions?: string[];
  },
  actorUsername?: string
): Promise<TauriUserDto> {
  if (isTauriRuntime()) {
    return invoke<TauriUserDto>("create_user", {
      input,
      actorUsername: actorUsername ?? null,
    });
  }
  throw new Error("إنشاء المستخدمين وحفظهم متاح داخل تطبيق سطح المكتب Tauri.");
}

export async function toggleUserActiveApi(
  targetUserId: number,
  isActive: boolean,
  actorUserId?: number,
  actorUsername?: string
): Promise<TauriUserDto> {
  if (isTauriRuntime()) {
    return invoke<TauriUserDto>("toggle_user_active", {
      targetUserId,
      isActive,
      actorUserId: actorUserId ?? null,
      actorUsername: actorUsername ?? null,
    });
  }
  throw new Error("تعديل حالة المستخدم متاح داخل تطبيق سطح المكتب Tauri.");
}

export async function listUserAuditLogs(
  action?: string,
  search?: string
): Promise<TauriUserAuditLogDto[]> {
  if (isTauriRuntime()) {
    return invoke<TauriUserAuditLogDto[]>("list_user_audit_logs", {
      action: action ?? null,
      search: search ?? null,
    });
  }
  return [];
}
