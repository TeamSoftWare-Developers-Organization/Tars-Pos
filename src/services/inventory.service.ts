import { and, eq, sql } from "drizzle-orm";
import { db } from "../db";
import {
  periodicInventories,
  periodicInventoryItems,
  products,
  purchaseInvoiceItems,
  purchaseInvoices,
  stockMovements,
  suppliers,
  warehouseStock,
} from "../db/schema";

export interface PurchaseItemInput {
  productId: number;
  quantity: number;
  unitCost: number;
}

export interface CreatePurchaseInvoiceInput {
  invoiceNumber: string;
  supplierId?: number;
  warehouseId: number;
  createdByUserId?: number;
  paidAmount: number;
  notes?: string;
  items: PurchaseItemInput[];
}

export interface PeriodicCountItemInput {
  productId: number;
  actualQuantity: number;
  notes?: string;
}

export interface ConductPeriodicInventoryInput {
  warehouseId: number;
  conductedByUserId?: number;
  notes?: string;
  items: PeriodicCountItemInput[];
}

/**
 * تسجيل فاتورة مشتريات وتحديث المخزن (الجرد المستمر حركة بحركة) ورصيد المورد داخل معاملة واحدة
 */
export async function createPurchaseInvoice(input: CreatePurchaseInvoiceInput) {
  if (input.items.length === 0) {
    throw new Error("لا يمكن إنشاء فاتورة مشتريات بدون أصناف.");
  }

  return db.transaction(async (tx) => {
    const totalAmount = input.items.reduce(
      (sum, item) => sum + item.quantity * item.unitCost,
      0
    );
    const remainingAmount = Math.max(0, totalAmount - input.paidAmount);
    const status =
      remainingAmount === 0
        ? "completed"
        : input.paidAmount > 0
          ? "partial"
          : "credit";

    const [invoice] = await tx
      .insert(purchaseInvoices)
      .values({
        invoiceNumber: input.invoiceNumber,
        supplierId: input.supplierId ?? null,
        warehouseId: input.warehouseId,
        createdByUserId: input.createdByUserId ?? null,
        status,
        totalAmount: totalAmount.toFixed(2),
        paidAmount: input.paidAmount.toFixed(2),
        remainingAmount: remainingAmount.toFixed(2),
        notes: input.notes ?? null,
      })
      .returning();

    for (const item of input.items) {
      const lineTotal = item.quantity * item.unitCost;

      await tx.insert(purchaseInvoiceItems).values({
        purchaseInvoiceId: invoice.id,
        productId: item.productId,
        quantity: item.quantity.toFixed(3),
        unitCost: item.unitCost.toFixed(2),
        lineTotal: lineTotal.toFixed(2),
      });

      // تحديث سعر التكلفة الأخير للمنتج
      await tx
        .update(products)
        .set({ costPrice: item.unitCost.toFixed(2), updatedAt: new Date() })
        .where(eq(products.id, item.productId));

      // تحديث رصيد المخزن (الجرد المستمر)
      const existingStock = await tx.query.warehouseStock.findFirst({
        where: and(
          eq(warehouseStock.warehouseId, input.warehouseId),
          eq(warehouseStock.productId, item.productId)
        ),
      });

      const prevQty = existingStock ? Number(existingStock.quantity) : 0;
      const newQty = prevQty + item.quantity;

      if (existingStock) {
        await tx
          .update(warehouseStock)
          .set({ quantity: newQty.toFixed(3), updatedAt: new Date() })
          .where(eq(warehouseStock.id, existingStock.id));
      } else {
        await tx.insert(warehouseStock).values({
          warehouseId: input.warehouseId,
          productId: item.productId,
          quantity: newQty.toFixed(3),
        });
      }

      // تسجيل حركة المخزون (حركة بحركة)
      await tx.insert(stockMovements).values({
        warehouseId: input.warehouseId,
        productId: item.productId,
        movementType: "purchase",
        quantityChange: item.quantity.toFixed(3),
        quantityAfter: newQty.toFixed(3),
        referenceType: "purchase_invoice",
        referenceId: invoice.id,
        notes: `توريد فاتورة مشتريات رقم ${input.invoiceNumber}`,
        createdByUserId: input.createdByUserId ?? null,
      });
    }

    // تحديث مديونية المورد إذا كان هناك مبلغ متبقٍ
    if (input.supplierId && remainingAmount > 0) {
      await tx
        .update(suppliers)
        .set({
          currentBalance: sql`${suppliers.currentBalance} + ${remainingAmount.toFixed(2)}`,
        })
        .where(eq(suppliers.id, input.supplierId));
    }

    return invoice;
  });
}

/**
 * تنفيذ الجرد الدوري وحساب الفروقات وتسوية المخزون آلياً
 */
export async function conductPeriodicInventory(
  input: ConductPeriodicInventoryInput
) {
  if (input.items.length === 0) {
    throw new Error("لا يمكن تنفيذ جرد دوري بدون أصناف.");
  }

  return db.transaction(async (tx) => {
    const [inventory] = await tx
      .insert(periodicInventories)
      .values({
        warehouseId: input.warehouseId,
        conductedByUserId: input.conductedByUserId ?? null,
        status: "in_progress",
        notes: input.notes ?? null,
      })
      .returning();

    let totalVarianceValue = 0;

    for (const item of input.items) {
      const product = await tx.query.products.findFirst({
        where: eq(products.id, item.productId),
      });
      if (!product) {
        throw new Error(`المنتج رقم ${item.productId} غير موجود.`);
      }

      const stock = await tx.query.warehouseStock.findFirst({
        where: and(
          eq(warehouseStock.warehouseId, input.warehouseId),
          eq(warehouseStock.productId, item.productId)
        ),
      });

      const systemQty = stock ? Number(stock.quantity) : 0;
      const varianceQty = item.actualQuantity - systemQty;
      const varianceVal = varianceQty * Number(product.costPrice);
      totalVarianceValue += varianceVal;

      await tx.insert(periodicInventoryItems).values({
        inventoryId: inventory.id,
        productId: item.productId,
        systemQuantity: systemQty.toFixed(3),
        actualQuantity: item.actualQuantity.toFixed(3),
        varianceQuantity: varianceQty.toFixed(3),
        varianceValue: varianceVal.toFixed(2),
        notes: item.notes ?? null,
      });

      // تسوية الرصيد الفعلي في المخزن إذا كان هناك فرق
      if (Math.abs(varianceQty) > 0.0001) {
        if (stock) {
          await tx
            .update(warehouseStock)
            .set({
              quantity: item.actualQuantity.toFixed(3),
              updatedAt: new Date(),
            })
            .where(eq(warehouseStock.id, stock.id));
        } else {
          await tx.insert(warehouseStock).values({
            warehouseId: input.warehouseId,
            productId: item.productId,
            quantity: item.actualQuantity.toFixed(3),
          });
        }

        await tx.insert(stockMovements).values({
          warehouseId: input.warehouseId,
          productId: item.productId,
          movementType: "adjustment",
          quantityChange: varianceQty.toFixed(3),
          quantityAfter: item.actualQuantity.toFixed(3),
          referenceType: "periodic_inventory",
          referenceId: inventory.id,
          notes: `تسوية جرد دوري #${inventory.id} (فرق: ${varianceQty.toFixed(3)})`,
          createdByUserId: input.conductedByUserId ?? null,
        });
      }
    }

    const [completed] = await tx
      .update(periodicInventories)
      .set({
        status: "completed",
        totalVarianceValue: totalVarianceValue.toFixed(2),
        completedAt: new Date(),
      })
      .where(eq(periodicInventories.id, inventory.id))
      .returning();

    return completed;
  });
}
