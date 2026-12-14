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
  oemNumber: string | null;
  name: string;
  productType: string;
  viscosityGrade: string | null;
  unit: string;
  costPrice: string;
  sellingPrice: string;
  minStockAlert: string;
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

export interface InventoryWorkspaceService {
  fetchWorkspaceData: () => Promise<{
    products: InventoryProductRow[];
    suppliers: InventorySupplierRow[];
    warehouses: InventoryWarehouseRow[];
    stocks: InventoryStockRow[];
  }>;
  createSupplier: (input: {
    name: string;
    phone?: string;
    companyName?: string;
  }) => Promise<InventorySupplierRow>;
  createProduct: (input: {
    sku: string;
    name: string;
    productType: "spare_part" | "oil" | "accessory" | "service";
    oemNumber?: string;
    viscosityGrade?: string;
    unit?: string;
    costPrice: string;
    sellingPrice: string;
    minStockAlert?: string;
  }) => Promise<InventoryProductRow>;
  createPurchaseInvoice: (input: CreatePurchaseInvoiceInput) => Promise<unknown>;
  conductPeriodicInventory: (
    input: ConductPeriodicInventoryInput
  ) => Promise<unknown>;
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
          oemNumber: products.oemNumber,
          name: products.name,
          productType: products.productType,
          viscosityGrade: products.viscosityGrade,
          unit: products.unit,
          costPrice: products.costPrice,
          sellingPrice: products.sellingPrice,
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
        name: input.name.trim(),
        productType: input.productType,
        oemNumber: input.oemNumber?.trim() || null,
        viscosityGrade: input.viscosityGrade?.trim() || null,
        unit: input.unit?.trim() || "piece",
        costPrice: input.costPrice,
        sellingPrice: input.sellingPrice,
        minStockAlert: input.minStockAlert || "5.00",
      })
      .returning({
        id: products.id,
        sku: products.sku,
        oemNumber: products.oemNumber,
        name: products.name,
        productType: products.productType,
        viscosityGrade: products.viscosityGrade,
        unit: products.unit,
        costPrice: products.costPrice,
        sellingPrice: products.sellingPrice,
        minStockAlert: products.minStockAlert,
      });
    return created;
  },

  createPurchaseInvoice,
  conductPeriodicInventory,
};
