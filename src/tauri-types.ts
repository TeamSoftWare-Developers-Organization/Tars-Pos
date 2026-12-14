/**
 * واجهات وأوامر الربط مع نواة Rust (Tauri Commands) في مشروع Tars POS
 */

export interface InvoiceItemInput {
  productId: number;
  productName: string;
  quantity: string; // Decimal string (مثلاً "4.500" لتر زيت)
  unitCost: string; // سعر التكلفة
  unitPrice: string; // سعر البيع
  discount: string; // خصم السطر
}

export interface InvoicePaymentInput {
  paymentMethodCode: "cash" | "bank_transfer" | "card" | string;
  amount: string;
  referenceNumber?: string | null;
}

export interface InvoiceAuditRequest {
  items: InvoiceItemInput[];
  discountAmount: string;
  taxAmount: string;
  reportedTotalAmount: string;
  payments: InvoicePaymentInput[];
  customerCurrentDebt?: string;
  customerCreditLimit?: string;
}

export interface InvoiceAuditReport {
  isValid: boolean;
  calculatedSubtotal: string;
  calculatedTotal: string;
  cashPaid: string;
  bankTransferPaid: string;
  cardPaid: string;
  totalPaid: string;
  remainingCredit: string;
  overallMarginPercent: string;
  targetMarginPercent: string;
  creditRatioPercent: string;
  maxCreditRatioPercent: string;
  errors: string[];
  warnings: string[];
}

/** اسم مرادف لنتيجة أمر Rust verify_invoice لتمريرها مباشرة إلى createSalesInvoice */
export type RustVerifyInvoiceResult = InvoiceAuditReport;

export interface DailyClosingSummary {
  dailyClosingId: number;
  openingCashBalance: string;
  cashSalesInflow: string;
  cashReceiptsInflow: string;
  cashExpensesOutflow: string;
  expectedCashInDrawer: string;
  actualCashCounted: string | null;
  cashDifference: string | null;
  // مفصولة تماماً عن درج الكاش
  bankTransferTotal: string;
  bankReceiptsInflow: string;
  cardPaymentsTotal: string;
  totalNonCash: string;
  totalRevenueAllChannels: string;
  status: string;
}

export interface SaleItemInput {
  productId: number;
  quantity: string;
  unitPrice: string;
  discount?: string;
}

export interface SalePaymentInput {
  paymentMethodCode: "cash" | "bank_transfer" | "card";
  amount: string;
  referenceNumber?: string | null;
}

export interface CreateSalesInvoiceRequest {
  customerId?: number | null;
  warehouseId?: number | null;
  dailyClosingId?: number | null;
  createdByUserId?: number | null;
  discountAmount?: string;
  taxAmount?: string;
  notes?: string | null;
  items: SaleItemInput[];
  payments: SalePaymentInput[];
}

export interface CreateSalesInvoiceResult {
  invoiceId: number;
  invoiceNumber: string;
  dailyClosingId: number;
  journalEntryId: number;
  journalEntryNumber: string;
  status: string;
  totalAmount: string;
  paidAmount: string;
  cashPaid: string;
  bankTransferPaid: string;
  cardPaid: string;
  remainingCredit: string;
}

export interface CreateCustomerReceiptRequest {
  customerId: number;
  paymentMethodCode: "cash" | "bank_transfer";
  amount: string;
  referenceNumber?: string | null;
  notes?: string | null;
  dailyClosingId?: number | null;
  createdByUserId?: number | null;
}

export interface CreateCustomerReceiptResult {
  receiptId: number;
  receiptNumber: string;
  customerId: number;
  dailyClosingId: number;
  journalEntryId: number;
  amount: string;
  newCustomerDebt: string;
  paymentMethodCode: string;
}

export interface CustomerDebtDto {
  id: number;
  name: string;
  phone: string | null;
  vehicleInfo: string | null;
  creditLimit: string;
  currentDebt: string;
  availableCredit: string;
}

export interface CustomerStatementEntryDto {
  entryType: "invoice" | "receipt" | string;
  referenceNumber: string;
  createdAt: string;
  debit: string;
  credit: string;
  paymentMethod: string | null;
  notes: string | null;
}

export interface PosProductDto {
  id: number;
  sku: string;
  name: string;
  productType: string;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  stockQuantity: string;
}

export interface OpenShiftDto {
  id: number;
  openingCashBalance: string;
  status: string;
  openedAt: string;
}

export interface PosBootstrapData {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  customers: CustomerDebtDto[];
  defaultWarehouseId: number;
}

export interface DailyClosingVariancesRequest {
  openingCash: string;
  cashIn: string;
  cashOut: string;
  actualCash: string;
  expectedTransfer: string;
  actualTransfer: string;
  expectedCredit: string;
  actualCredit: string;
}

export interface DailyClosingVariances {
  expectedCash: string;
  actualCash: string;
  cashVariance: string;
  expectedTransfer: string;
  actualTransfer: string;
  transferVariance: string;
  expectedCredit: string;
  actualCredit: string;
  creditVariance: string;
  hasAnyVariance: boolean;
}

export interface BackupResult {
  success: boolean;
  filePath: string;
  fileSizeBytes: number;
  createdAt: string;
  message: string;
}

export interface AiEngineResult {
  success: boolean;
  task: string;
  insightsCount: number;
  summary: string;
  recommendations: Record<string, unknown>[];
}

export interface RunAiEngineRequest {
  task?: "full_analysis" | "reorder_forecast" | "margin_audit" | "anomaly_detection";
  pythonBin?: string;
  scriptPath?: string;
  timeoutSeconds?: number;
}

export interface AiEngineRunResult extends AiEngineResult {
  exitCode: number | null;
  durationMs: number;
  pythonBinUsed: string;
  scriptPathUsed: string;
  stderr: string;
}
