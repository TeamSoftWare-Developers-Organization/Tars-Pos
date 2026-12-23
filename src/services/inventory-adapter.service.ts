import { invoke } from "@tauri-apps/api/core";
import { desc, eq } from "drizzle-orm";
import { db } from "../db";
import {
  products,
  suppliers,
  warehouseStock,
  warehouses,
} from "../db/schema";
import {
  type ConductPeriodicInventoryInput,
  type CreatePurchaseInvoiceInput,
  conductPeriodicInventory,
  createPurchaseInvoice,
} from "./inventory.service";

export interface InventoryProductRow {
  id: number;
  sku: string;
  barcode?: string | null;
  oemNumber: string | null;
  name: string;
  productType: string;
  viscosityGrade: string | null;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  unitsPerBox?: string;
  boxSellingPrice?: string | null;
  minStockAlert: string;
  categoryId?: number | null;
  categoryName?: string | null;
}

export interface InventoryCategoryRow {
  id: number;
  name: string;
  description: string | null;
  isActive?: boolean;
  productsCount: number;
  itemsCount?: number;
}

export interface InventorySupplierRow {
  id: number;
  name: string;
  phone: string | null;
  companyName: string | null;
  currentBalance: string;
}

export interface InventoryWarehouseRow {
  id: number;
  code: string;
  name: string;
  isMain: boolean;
}

export interface InventoryStockRow {
  warehouseId: number;
  productId: number;
  quantity: string;
}

export interface InventoryPurchaseInvoiceItemRow {
  productName: string;
  sku: string;
  quantity: string;
  unitCost: string;
  lineTotal: string;
}

export interface InventoryPurchaseInvoiceRow {
  id: number;
  invoiceNumber: string;
  supplierName: string;
  warehouseName: string;
  itemsSummary: string;
  items?: InventoryPurchaseInvoiceItemRow[];
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: string;
  createdAt: string;
}

export interface SupplierCreditSummaryRow {
  supplierId: number | null;
  supplierName: string;
  invoicesCount: number;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  paymentStatus: "unpaid" | "partial" | "paid" | string;
}

export interface CreditPurchaseInvoiceRow {
  id: number;
  invoiceNumber: string;
  supplierId: number | null;
  supplierName: string;
  warehouseName: string;
  totalAmount: string;
  paidAmount: string;
  remainingAmount: string;
  status: "unpaid" | "partial" | "paid" | string;
  createdAt: string;
}

export interface CreditPurchaseStatementsRow {
  totalCreditAmount: string;
  totalPaidAmount: string;
  totalRemainingAmount: string;
  invoicesCount: number;
  suppliersSummary: SupplierCreditSummaryRow[];
  invoices: CreditPurchaseInvoiceRow[];
}

export interface InventoryWorkspaceService {
  fetchWorkspaceData: () => Promise<{
    products: InventoryProductRow[];
    suppliers: InventorySupplierRow[];
    warehouses: InventoryWarehouseRow[];
    stocks: InventoryStockRow[];
    purchaseInvoices?: InventoryPurchaseInvoiceRow[];
    categories?: InventoryCategoryRow[];
  }>;
  createCategory?: (input: {
    name: string;
    description?: string;
  }) => Promise<InventoryCategoryRow>;
  deleteCategory?: (categoryId: number) => Promise<boolean>;
  createSupplier: (input: {
    name: string;
    phone?: string;
    companyName?: string;
  }) => Promise<InventorySupplierRow>;
  createProduct: (input: {
    sku: string;
    barcode?: string;
    name: string;
    productType: "spare_part" | "oil" | "accessory" | "service";
    oemNumber?: string;
    viscosityGrade?: string;
    unit?: string;
    costPrice: string;
    sellingPrice: string;
    unitsPerBox?: string;
    boxSellingPrice?: string;
    minStockAlert?: string;
    categoryId?: number | null;
  }) => Promise<InventoryProductRow>;
  updateProduct?: (input: {
    id: number;
    sku: string;
    barcode?: string;
    name: string;
    productType: "spare_part" | "oil" | "accessory" | "service";
    oemNumber?: string;
    viscosityGrade?: string;
    unit?: string;
    costPrice: string;
    sellingPrice: string;
    unitsPerBox?: string;
    boxSellingPrice?: string;
    minStockAlert?: string;
    stockQuantity?: string;
    categoryId?: number | null;
  }) => Promise<InventoryProductRow>;
  deleteProduct?: (productId: number) => Promise<boolean>;
  createPurchaseInvoice: (input: CreatePurchaseInvoiceInput) => Promise<unknown>;
  conductPeriodicInventory: (
    input: ConductPeriodicInventoryInput
  ) => Promise<unknown>;
  getCreditPurchaseStatements?: (filter?: {
    supplierId?: number | null;
    paymentStatus?: string;
    dateFrom?: string;
    dateTo?: string;
  }) => Promise<CreditPurchaseStatementsRow>;
  payPurchaseInvoice?: (input: {
    purchaseInvoiceId: number;
    amount: number;
    paymentMethod: "cash" | "bank_transfer";
    notes?: string;
  }) => Promise<CreditPurchaseInvoiceRow>;
}

/**
 * محوّل الربط بين واجهة InventoryWorkspacePage وطبقة Drizzle ORM / inventory.service.ts
 */
export const drizzleInventoryService: InventoryWorkspaceService = {
  async fetchWorkspaceData() {
    const [prodRows, supRows, whRows, stockRows] = await Promise.all([
      db
        .select({
          id: products.id,
          sku: products.sku,
          barcode: products.barcode,
          oemNumber: products.oemNumber,
          name: products.name,
          productType: products.productType,
          viscosityGrade: products.viscosityGrade,
          unit: products.unit,
          costPrice: products.costPrice,
          sellingPrice: products.sellingPrice,
          unitsPerBox: products.unitsPerBox,
          boxSellingPrice: products.boxSellingPrice,
          minStockAlert: products.minStockAlert,
        })
        .from(products)
        .where(eq(products.isActive, true))
        .orderBy(desc(products.id)),
      db
        .select({
          id: suppliers.id,
          name: suppliers.name,
          phone: suppliers.phone,
          companyName: suppliers.companyName,
          currentBalance: suppliers.currentBalance,
        })
        .from(suppliers)
        .where(eq(suppliers.isActive, true))
        .orderBy(desc(suppliers.id)),
      db
        .select({
          id: warehouses.id,
          code: warehouses.code,
          name: warehouses.name,
          isMain: warehouses.isMain,
        })
        .from(warehouses)
        .where(eq(warehouses.isActive, true)),
      db
        .select({
          warehouseId: warehouseStock.warehouseId,
          productId: warehouseStock.productId,
          quantity: warehouseStock.quantity,
        })
        .from(warehouseStock),
    ]);

    return {
      products: prodRows,
      suppliers: supRows,
      warehouses: whRows,
      stocks: stockRows,
    };
  },

  async createSupplier(input) {
    const [created] = await db
      .insert(suppliers)
      .values({
        name: input.name.trim(),
        phone: input.phone?.trim() || null,
        companyName: input.companyName?.trim() || null,
      })
      .returning({
        id: suppliers.id,
        name: suppliers.name,
        phone: suppliers.phone,
        companyName: suppliers.companyName,
        currentBalance: suppliers.currentBalance,
      });
    return created;
  },

  async createProduct(input) {
    const [created] = await db
      .insert(products)
      .values({
        sku: input.sku.trim(),
        barcode: input.barcode?.trim() || null,
        name: input.name.trim(),
        productType: input.productType,
        oemNumber: input.oemNumber?.trim() || null,
        viscosityGrade: input.viscosityGrade?.trim() || null,
        unit: input.unit?.trim() || "piece",
        costPrice: input.costPrice,
        sellingPrice: input.sellingPrice,
        unitsPerBox: input.unitsPerBox?.trim() || "1.000",
        boxSellingPrice: input.boxSellingPrice?.trim() || null,
        minStockAlert: input.minStockAlert || "5.00",
      })
      .returning({
        id: products.id,
        sku: products.sku,
        barcode: products.barcode,
        oemNumber: products.oemNumber,
        name: products.name,
        productType: products.productType,
        viscosityGrade: products.viscosityGrade,
        unit: products.unit,
        costPrice: products.costPrice,
        sellingPrice: products.sellingPrice,
        unitsPerBox: products.unitsPerBox,
        boxSellingPrice: products.boxSellingPrice,
        minStockAlert: products.minStockAlert,
      });
    return created;
  },

  createPurchaseInvoice,
  conductPeriodicInventory,
};

const isTauriRuntime = () =>
  typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * خدمة المخزون والمشتريات والجرد الرسمية لتطبيق سطح المكتب (Tauri + Rust + PostgreSQL المدمج).
 * تستدعي أوامر Rust مباشرةً بدلاً من عميل pg الخاص بـ Node.js.
 */
export const tauriInventoryService: InventoryWorkspaceService = {
  async fetchWorkspaceData() {
    if (isTauriRuntime()) {
      return invoke<{
        products: InventoryProductRow[];
        suppliers: InventorySupplierRow[];
        warehouses: InventoryWarehouseRow[];
        stocks: InventoryStockRow[];
        purchaseInvoices?: InventoryPurchaseInvoiceRow[];
        categories?: InventoryCategoryRow[];
      }>("inventory_fetch_workspace_data");
    }
    return {
      products: [],
      suppliers: [],
      warehouses: [{ id: 1, code: "WH_MAIN", name: "المخزن الرئيسي", isMain: true }],
      stocks: [],
      purchaseInvoices: [],
      categories: [],
    };
  },

  async createCategory(input) {
    if (isTauriRuntime()) {
      return invoke<InventoryCategoryRow>("inventory_create_category", { input });
    }
    throw new Error("إدارة التصنيفات تتطلب تشغيل تطبيق سطح المكتب Tauri.");
  },

  async deleteCategory(categoryId) {
    if (isTauriRuntime()) {
      return invoke<boolean>("inventory_delete_category", { categoryId });
    }
    throw new Error("حذف التصنيف يتطلب تشغيل تطبيق سطح المكتب Tauri.");
  },

  async createSupplier(input) {
    if (isTauriRuntime()) {
      return invoke<InventorySupplierRow>("inventory_create_supplier", {
        input,
      });
    }
    throw new Error("إضافة المورد متاحة داخل تطبيق سطح المكتب.");
  },

  async createProduct(input) {
    if (isTauriRuntime()) {
      return invoke<InventoryProductRow>("inventory_create_product", {
        input,
      });
    }
    throw new Error("إضافة الصنف متاحة داخل تطبيق سطح المكتب.");
  },

  async updateProduct(input) {
    if (isTauriRuntime()) {
      return invoke<InventoryProductRow>("inventory_update_product", {
        input,
      });
    }
    throw new Error("تعديل الصنف متاح داخل تطبيق سطح المكتب.");
  },

  async deleteProduct(productId) {
    if (isTauriRuntime()) {
      return invoke<boolean>("inventory_delete_product", {
        productId,
      });
    }
    throw new Error("حذف الصنف متاح داخل تطبيق سطح المكتب.");
  },

  async createPurchaseInvoice(input) {
    if (isTauriRuntime()) {
      return invoke<number>("inventory_create_purchase_invoice", {
        input,
      });
    }
    throw new Error("تسجيل فاتورة المشتريات متاح داخل تطبيق سطح المكتب.");
  },

  async conductPeriodicInventory(input) {
    if (isTauriRuntime()) {
      return invoke<number>("inventory_conduct_periodic_count", {
        input,
      });
    }
    throw new Error("اعتماد الجرد الدوري متاح داخل تطبيق سطح المكتب.");
  },

  async getCreditPurchaseStatements(filter) {
    if (isTauriRuntime()) {
      return invoke<CreditPurchaseStatementsRow>(
        "inventory_get_credit_purchase_statements",
        { filter: filter ?? null }
      );
    }
    return {
      totalCreditAmount: "0.00",
      totalPaidAmount: "0.00",
      totalRemainingAmount: "0.00",
      invoicesCount: 0,
      suppliersSummary: [],
      invoices: [],
    };
  },

  async payPurchaseInvoice(input) {
    if (isTauriRuntime()) {
      return invoke<CreditPurchaseInvoiceRow>(
        "inventory_pay_purchase_invoice",
        { input }
      );
    }
    throw new Error("سداد فاتورة الشراء متاح داخل تطبيق سطح المكتب.");
  },
};
