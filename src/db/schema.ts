import {
  pgTable,
  pgEnum,
  serial,
  varchar,
  text,
  integer,
  numeric,
  boolean,
  timestamp,
  jsonb,
  uniqueIndex,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
export * from "./auth.schema";

// ==========================================
// 1. Enums (الأنواع الثابتة)
// ==========================================

export const productTypeEnum = pgEnum("product_type", [
  "spare_part", // قطعة غيار
  "oil",        // زيت / سوائل
  "accessory",  // إكسسوار / مستهلكات
  "service",    // خدمة / مصنعية
]);

export const treasuryAccountTypeEnum = pgEnum("treasury_account_type", [
  "cash_box",     // خزينة الكاش
  "bank_account", // حساب بنكي / تحويل
  "wallet",       // محفظة إلكترونية
]);

export const treasuryTxTypeEnum = pgEnum("treasury_tx_type", [
  "inflow",   // قبض / إيداع
  "outflow",  // صرف / سحب
  "transfer", // تحويل بين الخزائن
]);

export const invoiceStatusEnum = pgEnum("invoice_status", [
  "draft",     // مسودة
  "completed", // مكتملة
  "partial",   // مدفوعة جزئياً (آجل)
  "credit",    // آجل بالكامل
  "returned",  // مرتجع
  "cancelled", // ملغاة
]);

export const stockMovementTypeEnum = pgEnum("stock_movement_type", [
  "purchase",   // شراء / توريد
  "sale",       // بيع
  "return_in",  // مرتجع مبيعات (دخول للمخزن)
  "return_out", // مرتجع مشتريات (خروج من المخزن)
  "adjustment", // تسوية جردية
  "transfer",   // تحويل مخزني
  "damaged",    // تالف / إعدام مخزني
]);

export const shiftStatusEnum = pgEnum("shift_status", [
  "open",   // وردية مفتوحة
  "closed", // وردية مغلقة (إغلاق اليومية)
]);

export const periodicInventoryStatusEnum = pgEnum("periodic_inventory_status", [
  "in_progress", // قيد الجرد
  "completed",   // مكتمل وتمت تسوية الفروقات
  "cancelled",   // ملغى
]);

export const backupStatusEnum = pgEnum("backup_status", [
  "success", // ناجح
  "failed",  // فاشل
]);

export const voucherPurposeEnum = pgEnum("voucher_purpose", [
  "customer_debt",   // تحصيل مديونية عميل
  "supplier_payment",// سداد مستحقات مورد
  "operating_expense",// مصروف تشغيلي
  "other",           // أخرى
]);

export const accountTypeEnum = pgEnum("account_type", [
  "asset",     // أصول
  "liability", // التزامات / خصوم
  "equity",    // حقوق ملكية
  "revenue",   // إيرادات
  "expense",   // مصروفات / تكاليف
]);

// ==========================================
// 2. الإعدادات والمستخدمون
// ==========================================

export const systemSettings = pgTable("system_settings", {
  id: serial("id").primaryKey(),
  key: varchar("key", { length: 100 }).notNull().unique(),
  value: text("value").notNull(),
  description: text("description"),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  username: varchar("username", { length: 60 }).notNull().unique(),
  fullName: varchar("full_name", { length: 120 }).notNull(),
  passwordHash: text("password_hash").notNull(),
  role: varchar("role", { length: 30 }).default("cashier").notNull(), // admin, manager, cashier, warehouse
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ==========================================
// 3. الخزينة وطرق الدفع وإغلاق اليومية
// ==========================================

export const treasuryAccounts = pgTable("treasury_accounts", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 50 }).notNull().unique(), // e.g., MAIN_CASH, MAIN_BANK
  name: varchar("name", { length: 120 }).notNull(),
  type: treasuryAccountTypeEnum("type").notNull(), // cash_box | bank_account | wallet
  currency: varchar("currency", { length: 10 }).default("LYD").notNull(),
  balance: numeric("balance", { precision: 14, scale: 2 }).default("0.00").notNull(),
  accountNumber: varchar("account_number", { length: 100 }),
  isDefault: boolean("is_default").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

export const paymentMethods = pgTable("payment_methods", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 50 }).notNull().unique(), // cash, bank_transfer, card
  name: varchar("name", { length: 100 }).notNull(),
  treasuryAccountId: integer("treasury_account_id")
    .references(() => treasuryAccounts.id, { onDelete: "restrict" })
    .notNull(),
  requiresReference: boolean("requires_reference").default(false).notNull(), // رقم إيصال التحويل أو البطاقة
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const dailyClosings = pgTable("daily_closings", {
  id: serial("id").primaryKey(),
  businessDate: varchar("business_date", { length: 10 }), // YYYY-MM-DD بتوقيت الجهاز المحلي
  closingDate: timestamp("closing_date").defaultNow().notNull(),
  openedByUserId: integer("opened_by_user_id").references(() => users.id),
  closedByUserId: integer("closed_by_user_id").references(() => users.id),
  status: shiftStatusEnum("status").default("closed").notNull(),
  // 1. الكاش
  openingCashBalance: numeric("opening_cash_balance", { precision: 14, scale: 2 }).default("0.00").notNull(),
  expectedCashTotal: numeric("expected_cash_total", { precision: 14, scale: 2 }).default("0.00").notNull(),
  actualCashCounted: numeric("actual_cash_counted", { precision: 14, scale: 2 }),
  cashDifference: numeric("cash_difference", { precision: 14, scale: 2 }).default("0.00").notNull(),
  // 2. التحويل والبطاقات
  expectedTransfer: numeric("expected_transfer", { precision: 14, scale: 2 }).default("0.00").notNull(),
  actualTransfer: numeric("actual_transfer", { precision: 14, scale: 2 }).default("0.00").notNull(),
  transferVariance: numeric("transfer_variance", { precision: 14, scale: 2 }).default("0.00").notNull(),
  // 3. الآجل / الديون
  expectedCredit: numeric("expected_credit", { precision: 14, scale: 2 }).default("0.00").notNull(),
  actualCredit: numeric("actual_credit", { precision: 14, scale: 2 }).default("0.00").notNull(),
  creditVariance: numeric("credit_variance", { precision: 14, scale: 2 }).default("0.00").notNull(),
  // ملخصات إضافية
  totalBankTransfers: numeric("total_bank_transfers", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalCardPayments: numeric("total_card_payments", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalCashReceipts: numeric("total_cash_receipts", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalBankReceipts: numeric("total_bank_receipts", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalSalesReturns: numeric("total_sales_returns", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalSales: numeric("total_sales", { precision: 14, scale: 2 }).default("0.00").notNull(),
  totalExpenses: numeric("total_expenses", { precision: 14, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  openedAt: timestamp("opened_at").defaultNow().notNull(),
  closedAt: timestamp("closed_at"),
});

// ==========================================
// 4. المخازن، التصنيفات، قطع الغيار والزيوت
// ==========================================

export const warehouses = pgTable("warehouses", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 50 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  location: varchar("location", { length: 255 }),
  isMain: boolean("is_main").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const categories = pgTable("categories", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  parentId: integer("parent_id"),
  description: text("description"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    sku: varchar("sku", { length: 80 }).notNull().unique(),
    barcode: varchar("barcode", { length: 100 }),
    oemNumber: varchar("oem_number", { length: 100 }), // رقم القطعة الأصلي OEM لقطع الغيار
    name: varchar("name", { length: 200 }).notNull(),
    productType: productTypeEnum("product_type").default("spare_part").notNull(),
    categoryId: integer("category_id").references(() => categories.id, { onDelete: "set null" }),
    brand: varchar("brand", { length: 100 }),

    // خصائص خاصة بالزيوت وقطع الغيار
    viscosityGrade: varchar("viscosity_grade", { length: 30 }), // مثل 5W-30, 10W-40, 20W-50
    volumeLiters: numeric("volume_liters", { precision: 8, scale: 2 }), // حجم العبوة باللتر (1L, 4L, 5L, برميل 208L)
    compatibleVehicles: jsonb("compatible_vehicles").$type<string[]>().default([]), // الموديلات المتوافقة
    unit: varchar("unit", { length: 30 }).default("piece").notNull(), // piece, liter, carton, set

    // التسعير والحدود ووحدات الصندوق
    costPrice: numeric("cost_price", { precision: 12, scale: 2 }).default("0.00").notNull(),
    sellingPrice: numeric("selling_price", { precision: 12, scale: 2 }).default("0.00").notNull(),
    wholesalePrice: numeric("wholesale_price", { precision: 12, scale: 2 }),
    unitsPerBox: numeric("units_per_box", { precision: 12, scale: 3 }).default("1.000").notNull(),
    boxSellingPrice: numeric("box_selling_price", { precision: 12, scale: 2 }),
    minStockAlert: numeric("min_stock_alert", { precision: 12, scale: 2 }).default("5.00").notNull(),

    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_products_barcode").on(table.barcode),
    index("idx_products_oem").on(table.oemNumber),
    index("idx_products_type").on(table.productType),
  ]
);

export const warehouseStock = pgTable(
  "warehouse_stock",
  {
    id: serial("id").primaryKey(),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "cascade" })
      .notNull(),
    productId: integer("product_id")
      .references(() => products.id, { onDelete: "cascade" })
      .notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).default("0.000").notNull(), // يدعم بيع الزيوت باللتر الكسري
    shelfLocation: varchar("shelf_location", { length: 60 }), // موقع الرف في المخزن (مثال: A-12)
    updatedAt: timestamp("updated_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("uq_warehouse_product").on(table.warehouseId, table.productId),
  ]
);

// ==========================================
// 5. العملاء والموردون
// ==========================================

export const customers = pgTable("customers", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 150 }).notNull(),
  phone: varchar("phone", { length: 40 }),
  address: text("address"),
  vehicleInfo: varchar("vehicle_info", { length: 200 }), // نوع وموديل سيارة العميل
  creditLimit: numeric("credit_limit", { precision: 14, scale: 2 }).default("0.00").notNull(),
  currentDebt: numeric("current_debt", { precision: 14, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const suppliers = pgTable("suppliers", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 150 }).notNull(),
  phone: varchar("phone", { length: 40 }),
  companyName: varchar("company_name", { length: 150 }),
  currentBalance: numeric("current_balance", { precision: 14, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ==========================================
// 6. فواتير المبيعات والمشتريات وحركة الخزينة والمخزون
// ==========================================

export const salesInvoices = pgTable(
  "sales_invoices",
  {
    id: serial("id").primaryKey(),
    invoiceNumber: varchar("invoice_number", { length: 50 }).notNull().unique(),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "restrict" })
      .notNull(),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id),
    createdByUserId: integer("created_by_user_id").references(() => users.id),

    status: invoiceStatusEnum("status").default("completed").notNull(),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }).default("0.00").notNull(),
    discountAmount: numeric("discount_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    taxAmount: numeric("tax_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    remainingAmount: numeric("remaining_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    dueDate: timestamp("due_date", { withTimezone: true }),

    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_sales_invoices_created_at").on(table.createdAt),
    index("idx_sales_invoices_status").on(table.status),
  ]
);

export const salesInvoiceItems = pgTable("sales_invoice_items", {
  id: serial("id").primaryKey(),
  invoiceId: integer("invoice_id")
    .references(() => salesInvoices.id, { onDelete: "cascade" })
    .notNull(),
  productId: integer("product_id")
    .references(() => products.id, { onDelete: "restrict" })
    .notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(), // لحساب هامش الربح الفعلي
  unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
  discount: numeric("discount", { precision: 12, scale: 2 }).default("0.00").notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
});

// مدفوعات الفاتورة (لدعم الدفع المختلط: جزء كاش + جزء تحويل بنكي في نفس الفاتورة)
export const invoicePayments = pgTable("invoice_payments", {
  id: serial("id").primaryKey(),
  salesInvoiceId: integer("sales_invoice_id")
    .references(() => salesInvoices.id, { onDelete: "cascade" })
    .notNull(),
  paymentMethodId: integer("payment_method_id")
    .references(() => paymentMethods.id, { onDelete: "restrict" })
    .notNull(),
  treasuryAccountId: integer("treasury_account_id")
    .references(() => treasuryAccounts.id, { onDelete: "restrict" })
    .notNull(),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  referenceNumber: varchar("reference_number", { length: 120 }), // رقم مرجع التحويل البنكي أو البطاقة
  paidAt: timestamp("paid_at").defaultNow().notNull(),
});

export const purchaseInvoices = pgTable("purchase_invoices", {
  id: serial("id").primaryKey(),
  invoiceNumber: varchar("invoice_number", { length: 50 }).notNull().unique(),
  supplierId: integer("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
  warehouseId: integer("warehouse_id")
    .references(() => warehouses.id, { onDelete: "restrict" })
    .notNull(),
  createdByUserId: integer("created_by_user_id").references(() => users.id),
  status: invoiceStatusEnum("status").default("completed").notNull(),
  totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
  paidAmount: numeric("paid_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
  remainingAmount: numeric("remaining_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
  dueDate: timestamp("due_date", { withTimezone: true }),
  notes: text("notes"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const purchaseInvoiceItems = pgTable("purchase_invoice_items", {
  id: serial("id").primaryKey(),
  purchaseInvoiceId: integer("purchase_invoice_id")
    .references(() => purchaseInvoices.id, { onDelete: "cascade" })
    .notNull(),
  productId: integer("product_id")
    .references(() => products.id, { onDelete: "restrict" })
    .notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
});

// ==========================================
// 6.05 مرتجعات المبيعات والمشتريات
// ==========================================

export const salesReturns = pgTable(
  "sales_returns",
  {
    id: serial("id").primaryKey(),
    returnNumber: varchar("return_number", { length: 50 }).notNull().unique(),
    originalInvoiceId: integer("original_invoice_id").references(() => salesInvoices.id, {
      onDelete: "set null",
    }),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "set null" }),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "restrict" })
      .notNull(),
    dailyClosingId: integer("daily_closing_id")
      .references(() => dailyClosings.id, { onDelete: "restrict" })
      .notNull(),
    refundMethod: varchar("refund_method", { length: 30 }).notNull(), // cash | bank_transfer | credit_offset
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    referenceNumber: varchar("reference_number", { length: 120 }),
    notes: text("notes"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_sales_returns_shift").on(table.dailyClosingId),
    index("idx_sales_returns_invoice").on(table.originalInvoiceId),
  ]
);

export const salesReturnItems = pgTable("sales_return_items", {
  id: serial("id").primaryKey(),
  salesReturnId: integer("sales_return_id")
    .references(() => salesReturns.id, { onDelete: "cascade" })
    .notNull(),
  productId: integer("product_id")
    .references(() => products.id, { onDelete: "restrict" })
    .notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(),
  unitPrice: numeric("unit_price", { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
});

export const purchaseReturns = pgTable(
  "purchase_returns",
  {
    id: serial("id").primaryKey(),
    returnNumber: varchar("return_number", { length: 50 }).notNull().unique(),
    originalPurchaseId: integer("original_purchase_id").references(
      () => purchaseInvoices.id,
      { onDelete: "set null" }
    ),
    supplierId: integer("supplier_id").references(() => suppliers.id, { onDelete: "set null" }),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "restrict" })
      .notNull(),
    settlementMethod: varchar("settlement_method", { length: 30 }).notNull(), // cash | bank_transfer | supplier_offset
    totalAmount: numeric("total_amount", { precision: 14, scale: 2 }).default("0.00").notNull(),
    referenceNumber: varchar("reference_number", { length: 120 }),
    notes: text("notes"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("idx_purchase_returns_invoice").on(table.originalPurchaseId)]
);

export const purchaseReturnItems = pgTable("purchase_return_items", {
  id: serial("id").primaryKey(),
  purchaseReturnId: integer("purchase_return_id")
    .references(() => purchaseReturns.id, { onDelete: "cascade" })
    .notNull(),
  productId: integer("product_id")
    .references(() => products.id, { onDelete: "restrict" })
    .notNull(),
  quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
  unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(),
  lineTotal: numeric("line_total", { precision: 14, scale: 2 }).notNull(),
});

// ==========================================
// 6.1 سندات قبض العملاء والقيود المحاسبية المزدوجة
// ==========================================

export const customerReceipts = pgTable(
  "customer_receipts",
  {
    id: serial("id").primaryKey(),
    receiptNumber: varchar("receipt_number", { length: 50 }).notNull().unique(),
    customerId: integer("customer_id")
      .references(() => customers.id, { onDelete: "restrict" })
      .notNull(),
    paymentMethodId: integer("payment_method_id")
      .references(() => paymentMethods.id, { onDelete: "restrict" })
      .notNull(),
    treasuryAccountId: integer("treasury_account_id")
      .references(() => treasuryAccounts.id, { onDelete: "restrict" })
      .notNull(),
    dailyClosingId: integer("daily_closing_id")
      .references(() => dailyClosings.id, { onDelete: "restrict" })
      .notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    referenceNumber: varchar("reference_number", { length: 120 }),
    notes: text("notes"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_customer_receipts_customer").on(table.customerId, table.createdAt),
    index("idx_customer_receipts_shift").on(table.dailyClosingId),
  ]
);

export const accounts = pgTable("accounts", {
  id: serial("id").primaryKey(),
  code: varchar("code", { length: 30 }).notNull().unique(),
  name: varchar("name", { length: 120 }).notNull(),
  accountType: accountTypeEnum("account_type").notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: serial("id").primaryKey(),
    entryNumber: varchar("entry_number", { length: 50 }).notNull().unique(),
    entryDate: timestamp("entry_date", { withTimezone: true }).defaultNow().notNull(),
    referenceType: varchar("reference_type", { length: 50 }).notNull(), // sales_invoice, customer_receipt, receipt_voucher, payment_voucher, daily_closing
    referenceId: integer("reference_id"),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id),
    description: text("description").notNull(),
    totalDebit: numeric("total_debit", { precision: 14, scale: 2 }).notNull(),
    totalCredit: numeric("total_credit", { precision: 14, scale: 2 }).notNull(),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_journal_entries_ref").on(table.referenceType, table.referenceId),
    index("idx_journal_entries_date").on(table.entryDate),
    index("idx_journal_entries_created_at").on(table.createdAt),
  ]
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: serial("id").primaryKey(),
    journalEntryId: integer("journal_entry_id")
      .references(() => journalEntries.id, { onDelete: "cascade" })
      .notNull(),
    accountId: integer("account_id")
      .references(() => accounts.id, { onDelete: "restrict" })
      .notNull(),
    debit: numeric("debit", { precision: 14, scale: 2 }).default("0.00").notNull(),
    credit: numeric("credit", { precision: 14, scale: 2 }).default("0.00").notNull(),
    description: text("description"),
  },
  (table) => [
    index("idx_journal_lines_entry").on(table.journalEntryId),
    index("idx_journal_lines_account").on(table.accountId),
  ]
);

export const treasuryTransactions = pgTable(
  "treasury_transactions",
  {
    id: serial("id").primaryKey(),
    treasuryAccountId: integer("treasury_account_id")
      .references(() => treasuryAccounts.id, { onDelete: "restrict" })
      .notNull(),
    paymentMethodId: integer("payment_method_id").references(() => paymentMethods.id),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id),
    txType: treasuryTxTypeEnum("tx_type").notNull(), // inflow | outflow | transfer
    category: varchar("category", { length: 60 }).notNull(), // sales, purchase, expense, customer_payment, transfer
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    balanceAfter: numeric("balance_after", { precision: 14, scale: 2 }).notNull(),
    referenceType: varchar("reference_type", { length: 50 }), // sales_invoice, purchase_invoice, manual
    referenceId: integer("reference_id"),
    externalRefNumber: varchar("external_ref_number", { length: 120 }),
    description: text("description"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_treasury_tx_account_date").on(table.treasuryAccountId, table.createdAt),
  ]
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: serial("id").primaryKey(),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "restrict" })
      .notNull(),
    productId: integer("product_id")
      .references(() => products.id, { onDelete: "restrict" })
      .notNull(),
    movementType: stockMovementTypeEnum("movement_type").notNull(),
    quantityChange: numeric("quantity_change", { precision: 12, scale: 3 }).notNull(), // موجب للإضافة، سالب للخصم
    quantityAfter: numeric("quantity_after", { precision: 12, scale: 3 }).notNull(),
    referenceType: varchar("reference_type", { length: 50 }), // sales_invoice, purchase_invoice, adjustment
    referenceId: integer("reference_id"),
    notes: text("notes"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_stock_movements_product_date").on(table.productId, table.createdAt),
  ]
);

// ==========================================
// 6.2 مصروفات النقل وجرد التالف
// ==========================================

export const transportExpenses = pgTable(
  "transport_expenses",
  {
    id: serial("id").primaryKey(),
    expenseNumber: varchar("expense_number", { length: 50 }).notNull().unique(),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id, {
      onDelete: "restrict",
    }),
    purchaseInvoiceId: integer("purchase_invoice_id").references(
      () => purchaseInvoices.id,
      { onDelete: "set null" }
    ),
    paymentMethodId: integer("payment_method_id")
      .references(() => paymentMethods.id, { onDelete: "restrict" })
      .notNull(),
    treasuryAccountId: integer("treasury_account_id")
      .references(() => treasuryAccounts.id, { onDelete: "restrict" })
      .notNull(),
    paymentMethodCode: varchar("payment_method_code", { length: 30 }).notNull(), // cash | bank_transfer
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    carrierName: varchar("carrier_name", { length: 150 }),
    referenceNumber: varchar("reference_number", { length: 120 }),
    notes: text("notes"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_transport_expenses_shift").on(table.dailyClosingId),
  ]
);

export const damagedInventory = pgTable(
  "damaged_inventory",
  {
    id: serial("id").primaryKey(),
    recordNumber: varchar("record_number", { length: 50 }).notNull().unique(),
    warehouseId: integer("warehouse_id")
      .references(() => warehouses.id, { onDelete: "restrict" })
      .notNull(),
    productId: integer("product_id")
      .references(() => products.id, { onDelete: "restrict" })
      .notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 3 }).notNull(),
    unitCost: numeric("unit_cost", { precision: 12, scale: 2 }).notNull(),
    totalLoss: numeric("total_loss", { precision: 14, scale: 2 }).notNull(),
    reason: text("reason").notNull(),
    damagedAt: timestamp("damaged_at", { withTimezone: true }).defaultNow().notNull(),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("idx_damaged_inventory_product").on(table.productId, table.damagedAt),
  ]
);

// ==========================================
// 6-ب. سندات القبض والصرف والقيود المحاسبية المزدوجة
// ==========================================

export const receiptVouchers = pgTable(
  "receipt_vouchers",
  {
    id: serial("id").primaryKey(),
    voucherNumber: varchar("voucher_number", { length: 50 }).notNull().unique(),
    purpose: voucherPurposeEnum("purpose").default("customer_debt").notNull(),
    customerId: integer("customer_id").references(() => customers.id, { onDelete: "restrict" }),
    paymentMethodId: integer("payment_method_id")
      .references(() => paymentMethods.id, { onDelete: "restrict" })
      .notNull(),
    treasuryAccountId: integer("treasury_account_id")
      .references(() => treasuryAccounts.id, { onDelete: "restrict" })
      .notNull(),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    referenceNumber: varchar("reference_number", { length: 120 }),
    description: text("description"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_receipt_vouchers_customer").on(table.customerId),
    index("idx_receipt_vouchers_created_at").on(table.createdAt),
  ]
);

export const paymentVouchers = pgTable(
  "payment_vouchers",
  {
    id: serial("id").primaryKey(),
    voucherNumber: varchar("voucher_number", { length: 50 }).notNull().unique(),
    purpose: voucherPurposeEnum("purpose").default("supplier_payment").notNull(),
    supplierId: integer("supplier_id").references(() => suppliers.id, { onDelete: "restrict" }),
    expenseCategory: varchar("expense_category", { length: 100 }),
    paymentMethodId: integer("payment_method_id")
      .references(() => paymentMethods.id, { onDelete: "restrict" })
      .notNull(),
    treasuryAccountId: integer("treasury_account_id")
      .references(() => treasuryAccounts.id, { onDelete: "restrict" })
      .notNull(),
    dailyClosingId: integer("daily_closing_id").references(() => dailyClosings.id),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    referenceNumber: varchar("reference_number", { length: 120 }),
    description: text("description"),
    createdByUserId: integer("created_by_user_id").references(() => users.id),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("idx_payment_vouchers_supplier").on(table.supplierId),
    index("idx_payment_vouchers_created_at").on(table.createdAt),
  ]
);

export const journalEntryLines = pgTable("journal_entry_lines", {
  id: serial("id").primaryKey(),
  journalEntryId: integer("journal_entry_id")
    .references(() => journalEntries.id, { onDelete: "cascade" })
    .notNull(),
  accountCode: varchar("account_code", { length: 50 }).notNull(), // e.g., 1101 (خزينة الكاش), 1102 (البنك), 1201 (العملاء), 2101 (الموردون), 4101 (المبيعات)
  accountName: varchar("account_name", { length: 120 }).notNull(),
  debit: numeric("debit", { precision: 14, scale: 2 }).default("0.00").notNull(),
  credit: numeric("credit", { precision: 14, scale: 2 }).default("0.00").notNull(),
  memo: text("memo"),
});

// ==========================================
// 7. الجرد الدوري والفروقات، سجل النسخ الاحتياطي، وتوقعات الذكاء الاصطناعي
// ==========================================

export const periodicInventories = pgTable("periodic_inventories", {
  id: serial("id").primaryKey(),
  warehouseId: integer("warehouse_id")
    .references(() => warehouses.id, { onDelete: "restrict" })
    .notNull(),
  conductedByUserId: integer("conducted_by_user_id").references(() => users.id),
  status: periodicInventoryStatusEnum("status").default("in_progress").notNull(),
  totalVarianceValue: numeric("total_variance_value", { precision: 14, scale: 2 }).default("0.00").notNull(),
  notes: text("notes"),
  startedAt: timestamp("started_at").defaultNow().notNull(),
  completedAt: timestamp("completed_at"),
});

export const periodicInventoryItems = pgTable("periodic_inventory_items", {
  id: serial("id").primaryKey(),
  inventoryId: integer("inventory_id")
    .references(() => periodicInventories.id, { onDelete: "cascade" })
    .notNull(),
  productId: integer("product_id")
    .references(() => products.id, { onDelete: "restrict" })
    .notNull(),
  systemQuantity: numeric("system_quantity", { precision: 12, scale: 3 }).notNull(),
  actualQuantity: numeric("actual_quantity", { precision: 12, scale: 3 }).notNull(),
  varianceQuantity: numeric("variance_quantity", { precision: 12, scale: 3 }).notNull(), // الفعلي - النظامي
  varianceValue: numeric("variance_value", { precision: 14, scale: 2 }).notNull(),
  notes: text("notes"),
});

export const backupLogs = pgTable("backup_logs", {
  id: serial("id").primaryKey(),
  filePath: text("file_path").notNull(),
  fileSizeBytes: integer("file_size_bytes").default(0).notNull(),
  status: backupStatusEnum("status").default("success").notNull(),
  engine: varchar("engine", { length: 30 }).default("pg_dump").notNull(),
  message: text("message"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const backupProfiles = pgTable("backup_profiles", {
  id: serial("id").primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  dbType: varchar("db_type", { length: 30 }).notNull(), // postgresql | sqlite | mysql
  host: varchar("host", { length: 150 }),
  port: integer("port"),
  databaseName: varchar("database_name", { length: 150 }),
  username: varchar("username", { length: 120 }),
  password: text("password"),
  sqliteFilePath: text("sqlite_file_path"),
  backupDir: text("backup_dir").default("./backups").notNull(),
  isDefault: boolean("is_default").default(false).notNull(),
  isActive: boolean("is_active").default(true).notNull(),
  lastBackupAt: timestamp("last_backup_at", { withTimezone: true }),
  lastStatus: varchar("last_status", { length: 30 }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const aiInsightsPredictions = pgTable("ai_insights_predictions", {
  id: serial("id").primaryKey(),
  insightType: varchar("insight_type", { length: 60 }).notNull(), // reorder_forecast, anomaly_detection, margin_alert, credit_ratio_alert
  productId: integer("product_id").references(() => products.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  confidenceScore: numeric("confidence_score", { precision: 5, scale: 2 }).default("85.00").notNull(),
  isResolved: boolean("is_resolved").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

export const aiInsights = pgTable("ai_insights", {
  id: serial("id").primaryKey(),
  insightType: varchar("insight_type", { length: 60 }).notNull(), // reorder_forecast, anomaly_detection, margin_alert
  productId: integer("product_id").references(() => products.id, { onDelete: "cascade" }),
  title: varchar("title", { length: 200 }).notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  isResolved: boolean("is_resolved").default(false).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// ==========================================
// 8. العلاقات (Drizzle Relations) للاستعلامات الموثّقة
// ==========================================

export const treasuryAccountsRelations = relations(treasuryAccounts, ({ many }) => ({
  paymentMethods: many(paymentMethods),
  transactions: many(treasuryTransactions),
}));

export const paymentMethodsRelations = relations(paymentMethods, ({ one }) => ({
  treasuryAccount: one(treasuryAccounts, {
    fields: [paymentMethods.treasuryAccountId],
    references: [treasuryAccounts.id],
  }),
}));

export const productsRelations = relations(products, ({ one, many }) => ({
  category: one(categories, {
    fields: [products.categoryId],
    references: [categories.id],
  }),
  warehouseStocks: many(warehouseStock),
  stockMovements: many(stockMovements),
}));

export const warehousesRelations = relations(warehouses, ({ many }) => ({
  stocks: many(warehouseStock),
  stockMovements: many(stockMovements),
}));

export const warehouseStockRelations = relations(warehouseStock, ({ one }) => ({
  warehouse: one(warehouses, {
    fields: [warehouseStock.warehouseId],
    references: [warehouses.id],
  }),
  product: one(products, {
    fields: [warehouseStock.productId],
    references: [products.id],
  }),
}));

export const salesInvoicesRelations = relations(salesInvoices, ({ one, many }) => ({
  customer: one(customers, {
    fields: [salesInvoices.customerId],
    references: [customers.id],
  }),
  warehouse: one(warehouses, {
    fields: [salesInvoices.warehouseId],
    references: [warehouses.id],
  }),
  dailyClosing: one(dailyClosings, {
    fields: [salesInvoices.dailyClosingId],
    references: [dailyClosings.id],
  }),
  items: many(salesInvoiceItems),
  payments: many(invoicePayments),
}));

export const salesInvoiceItemsRelations = relations(salesInvoiceItems, ({ one }) => ({
  invoice: one(salesInvoices, {
    fields: [salesInvoiceItems.invoiceId],
    references: [salesInvoices.id],
  }),
  product: one(products, {
    fields: [salesInvoiceItems.productId],
    references: [products.id],
  }),
}));

export const invoicePaymentsRelations = relations(invoicePayments, ({ one }) => ({
  invoice: one(salesInvoices, {
    fields: [invoicePayments.salesInvoiceId],
    references: [salesInvoices.id],
  }),
  paymentMethod: one(paymentMethods, {
    fields: [invoicePayments.paymentMethodId],
    references: [paymentMethods.id],
  }),
  treasuryAccount: one(treasuryAccounts, {
    fields: [invoicePayments.treasuryAccountId],
    references: [treasuryAccounts.id],
  }),
}));

export const receiptVouchersRelations = relations(receiptVouchers, ({ one }) => ({
  customer: one(customers, {
    fields: [receiptVouchers.customerId],
    references: [customers.id],
  }),
  paymentMethod: one(paymentMethods, {
    fields: [receiptVouchers.paymentMethodId],
    references: [paymentMethods.id],
  }),
  treasuryAccount: one(treasuryAccounts, {
    fields: [receiptVouchers.treasuryAccountId],
    references: [treasuryAccounts.id],
  }),
  dailyClosing: one(dailyClosings, {
    fields: [receiptVouchers.dailyClosingId],
    references: [dailyClosings.id],
  }),
}));

export const paymentVouchersRelations = relations(paymentVouchers, ({ one }) => ({
  supplier: one(suppliers, {
    fields: [paymentVouchers.supplierId],
    references: [suppliers.id],
  }),
  paymentMethod: one(paymentMethods, {
    fields: [paymentVouchers.paymentMethodId],
    references: [paymentMethods.id],
  }),
  treasuryAccount: one(treasuryAccounts, {
    fields: [paymentVouchers.treasuryAccountId],
    references: [treasuryAccounts.id],
  }),
  dailyClosing: one(dailyClosings, {
    fields: [paymentVouchers.dailyClosingId],
    references: [dailyClosings.id],
  }),
}));

export const customerReceiptsRelations = relations(customerReceipts, ({ one }) => ({
  customer: one(customers, {
    fields: [customerReceipts.customerId],
    references: [customers.id],
  }),
  paymentMethod: one(paymentMethods, {
    fields: [customerReceipts.paymentMethodId],
    references: [paymentMethods.id],
  }),
  treasuryAccount: one(treasuryAccounts, {
    fields: [customerReceipts.treasuryAccountId],
    references: [treasuryAccounts.id],
  }),
  dailyClosing: one(dailyClosings, {
    fields: [customerReceipts.dailyClosingId],
    references: [dailyClosings.id],
  }),
}));

export const accountsRelations = relations(accounts, ({ many }) => ({
  journalLines: many(journalLines),
}));

export const journalEntriesRelations = relations(journalEntries, ({ many }) => ({
  lines: many(journalEntryLines),
  journalLines: many(journalLines),
}));

export const journalEntryLinesRelations = relations(journalEntryLines, ({ one }) => ({
  journalEntry: one(journalEntries, {
    fields: [journalEntryLines.journalEntryId],
    references: [journalEntries.id],
  }),
}));

export const journalLinesRelations = relations(journalLines, ({ one }) => ({
  entry: one(journalEntries, {
    fields: [journalLines.journalEntryId],
    references: [journalEntries.id],
  }),
  account: one(accounts, {
    fields: [journalLines.accountId],
    references: [accounts.id],
  }),
}));
