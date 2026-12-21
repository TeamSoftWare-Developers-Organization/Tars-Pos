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
  businessDate?: string | null;
  openingCashBalance: string;
  cashSalesInflow: string;
  cashReceiptsInflow: string;
  cashExpensesOutflow: string;
  transportExpensesCash: string;
  salesReturnsCash: string;
  salesReturnsBank: string;
  expectedCashInDrawer: string;
  actualCashCounted: string | null;
  cashDifference: string | null;
  // مفصولة تماماً عن درج الكاش
  bankTransferTotal: string;
  bankReceiptsInflow: string;
  cardPaymentsTotal: string;
  creditSalesInflow?: string;
  totalNonCash: string;
  totalRevenueAllChannels: string;
  status: string;
  openedAt?: string | null;
  closedAt?: string | null;
}

export interface SaleItemInput {
  productId: number;
  quantity: string;
  unitPrice: string;
  discount?: string;
  saleUnit?: "piece" | "box";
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
  dueDate?: string | null;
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
  address?: string | null;
  vehicleInfo: string | null;
  creditLimit: string;
  currentDebt: string;
  availableCredit: string;
  notes?: string | null;
  createdAt?: string;
}

export interface CreateCustomerRequest {
  name: string;
  phone?: string | null;
  address?: string | null;
  vehicleInfo?: string | null;
  creditLimit?: string;
  notes?: string | null;
}

export interface UpdateCustomerRequest {
  id: number;
  name: string;
  phone?: string | null;
  address?: string | null;
  vehicleInfo?: string | null;
  creditLimit?: string;
  notes?: string | null;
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

export interface PosCategoryDto {
  id: number;
  name: string;
}

export interface PosProductDto {
  id: number;
  sku: string;
  barcode: string | null;
  name: string;
  productType: string;
  categoryId?: number | null;
  categoryName?: string | null;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  unitsPerBox: string;
  boxSellingPrice: string | null;
  minStockAlert: string;
  stockQuantity: string;
}

export interface OpenShiftDto {
  id: number;
  businessDate?: string;
  openingCashBalance: string;
  status: string;
  openedAt: string;
}

export interface PosBootstrapData {
  openShift: OpenShiftDto | null;
  products: PosProductDto[];
  categories?: PosCategoryDto[];
  customers: CustomerDebtDto[];
  defaultWarehouseId: number;
  nextInvoiceNumber?: string;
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

export interface ReturnItemInput {
  productId: number;
  quantity: string;
  unitPrice: string;
}

export interface CreateSalesReturnRequest {
  originalInvoiceId?: number | null;
  customerId?: number | null;
  warehouseId?: number | null;
  dailyClosingId?: number | null;
  refundMethod: "cash" | "bank_transfer" | "credit_offset";
  referenceNumber?: string | null;
  notes?: string | null;
  createdByUserId?: number | null;
  items: ReturnItemInput[];
}

export interface CreateSalesReturnResult {
  returnId: number;
  returnNumber: string;
  dailyClosingId: number;
  journalEntryId: number;
  totalAmount: string;
  refundMethod: string;
}

export interface CreatePurchaseReturnRequest {
  originalPurchaseId?: number | null;
  supplierId?: number | null;
  warehouseId?: number | null;
  settlementMethod: "cash" | "bank_transfer" | "supplier_offset";
  referenceNumber?: string | null;
  notes?: string | null;
  createdByUserId?: number | null;
  items: ReturnItemInput[];
}

export interface CreatePurchaseReturnResult {
  returnId: number;
  returnNumber: string;
  journalEntryId: number;
  totalAmount: string;
  settlementMethod: string;
}

export interface InvoiceForReturnDto {
  id: number;
  invoiceNumber: string;
  partyId: number | null;
  partyName: string | null;
  totalAmount: string;
  createdAt: string;
}

export interface ReturnRecordDto {
  id: number;
  returnNumber: string;
  returnType: "sales" | "purchase" | string;
  partyName: string | null;
  method: string;
  totalAmount: string;
  createdAt: string;
  notes: string | null;
}

export interface SupplierDto {
  id: number;
  name: string;
  currentBalance: string;
}

export interface ReturnsBootstrapData {
  salesInvoices: InvoiceForReturnDto[];
  purchaseInvoices: InvoiceForReturnDto[];
  suppliers: SupplierDto[];
  recentReturns: ReturnRecordDto[];
}

export interface BackupProfileDto {
  id: number;
  name: string;
  dbType: "postgresql" | "sqlite" | "mysql" | string;
  host: string | null;
  port: number | null;
  databaseName: string | null;
  username: string | null;
  sqliteFilePath: string | null;
  backupDir: string;
  isDefault: boolean;
  lastBackupAt: string | null;
  lastStatus: string | null;
}

export interface SaveBackupProfileRequest {
  id?: number | null;
  name: string;
  dbType: "postgresql" | "sqlite" | "mysql";
  host?: string | null;
  port?: number | null;
  databaseName?: string | null;
  username?: string | null;
  password?: string | null;
  sqliteFilePath?: string | null;
  backupDir: string;
  isDefault: boolean;
}

export interface BackupLogDto {
  id: number;
  filePath: string;
  fileSizeBytes: number;
  status: string;
  engine: string;
  message: string | null;
  createdAt: string;
}

export interface CreateTransportExpenseRequest {
  purchaseInvoiceId?: number | null;
  dailyClosingId?: number | null;
  paymentMethodCode: "cash" | "bank_transfer";
  amount: string;
  carrierName?: string | null;
  referenceNumber?: string | null;
  notes?: string | null;
  createdByUserId?: number | null;
}

export interface TransportExpenseDto {
  id: number;
  expenseNumber: string;
  paymentMethodCode: string;
  amount: string;
  carrierName: string | null;
  referenceNumber: string | null;
  notes: string | null;
  createdAt: string;
}

export interface PurchaseCreditItemInput {
  productId: number;
  quantity: string;
  unitCost: string;
}

export interface CreatePurchaseCreditInvoiceRequest {
  supplierId: number;
  warehouseId?: number | null;
  paidAmount?: string;
  paymentMethodCode?: "cash" | "bank_transfer";
  dueDate?: string | null;
  notes?: string | null;
  createdByUserId?: number | null;
  items: PurchaseCreditItemInput[];
}

export interface CreatePurchaseCreditInvoiceResult {
  invoiceId: number;
  invoiceNumber: string;
  status: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  journalEntryId: number;
}

export interface RecordDamagedInventoryRequest {
  warehouseId?: number | null;
  productId: number;
  quantity: string;
  reason: string;
  damagedAt?: string | null;
  createdByUserId?: number | null;
}

export interface DamagedInventoryDto {
  id: number;
  recordNumber: string;
  productId: number;
  productName: string;
  quantity: string;
  unitCost: string;
  totalLoss: string;
  reason: string;
  damagedAt: string;
}

export interface SalesArchiveFilter {
  search?: string;
  status?: "all" | "completed" | "partial" | "credit";
  paymentMethod?: "all" | "cash" | "bank_transfer" | "credit";
  fromDate?: string;
  toDate?: string;
  page?: number;
  pageSize?: number;
}

export interface SalesArchiveRowDto {
  id: number;
  invoiceNumber: string;
  customerId: number | null;
  customerName: string | null;
  status: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  paymentSummary: string;
  dueDate: string | null;
  createdAt: string;
}

export interface SalesArchiveResponse {
  items: SalesArchiveRowDto[];
  totalCount: number;
  page: number;
  pageSize: number;
}

export interface SalesInvoiceDetailItemDto {
  productId: number;
  productName: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface SalesInvoiceDetailPaymentDto {
  paymentMethodCode: string;
  amount: string;
  referenceNumber: string | null;
}

export interface SalesInvoiceDetailsDto {
  id: number;
  invoiceNumber: string;
  customerId: number | null;
  customerName: string | null;
  status: string;
  subtotal: string;
  discountAmount: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  dueDate: string | null;
  notes: string | null;
  createdAt: string;
  items: SalesInvoiceDetailItemDto[];
  payments: SalesInvoiceDetailPaymentDto[];
}

export interface OperationsLogsDto {
  transportExpenses: TransportExpenseDto[];
  damagedRecords: DamagedInventoryDto[];
}

export interface UpdateCheckResult {
  currentVersion: string;
  updateAvailable: boolean;
  latestVersion: string | null;
  date: string | null;
  notes: string | null;
  repoUrl: string;
}

export interface GitCommitUpdateItem {
  hash: string;
  message: string;
  date: string;
}

export interface GitUpdateSummary {
  status: string;
  updateAvailable: boolean;
  pendingCount: number;
  latestRef: string | null;
  branch: string;
  summary: string;
  commits: GitCommitUpdateItem[];
}

export interface UpdateProgressPayload {
  stage: "checking" | "downloading" | "installing" | "completed" | string;
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number;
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

export interface ResetAllDataResult {
  success: boolean;
  safetyBackupPath: string;
  message: string;
}
