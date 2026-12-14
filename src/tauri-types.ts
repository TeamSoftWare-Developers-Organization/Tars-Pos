import "dotenv/config";

/**
 * واجهات وأوامر الربط مع نواة Rust (Tauri Commands) في مشروع Tars POS
 */

export interface InvoiceItemInput {
  productId: number;
  productName: string;
  quantity: string;  // Decimal string (مثلاً "4.500" لتر زيت)
  unitCost: string;  // سعر التكلفة
  unitPrice: string; // سعر البيع
  discount: string;  // خصم السطر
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
  cashExpensesOutflow: string;
  expectedCashInDrawer: string;
  actualCashCounted: string | null;
  cashDifference: string | null;
  // مفصولة تماماً عن درج الكاش
  bankTransferTotal: string;
  cardPaymentsTotal: string;
  totalNonCash: string;
  totalRevenueAllChannels: string;
  status: string;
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
