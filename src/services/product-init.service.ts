import { db } from "../db";
import { products, stockMovements, warehouseStock } from "../db/schema";
import {
  type DecimalInput,
  fromCents,
  fromMillis,
  toCents,
  toMillis,
} from "../utils/decimal";

export interface CreateProductWithInitialStockInput {
  sku: string;
  barcode?: string | null;
  oemNumber?: string | null;
  name: string;
  isOil: boolean;
  categoryId?: number | null;
  brand?: string | null;
  viscosityGrade?: string | null;
  volumeLiters?: DecimalInput | null;
  unit?: string;
  costPrice: DecimalInput;
  sellingPrice: DecimalInput;
  minStockLevel?: DecimalInput;
  warehouseId: number;
  initialQuantity?: DecimalInput;
  shelfLocation?: string | null;
  createdByUserId?: number | null;
}

/**
 * إدراج صنف جديد (قطعة غيار أو زيت) في products وتهيئة رصيده الأولي في warehouse_stock
 * وتوثيق حركة الجرد المستمر (stock_movements) إذا كان الرصيد الافتتاحي > 0 ضمن معاملة ذرية واحدة.
 */
export async function createProductWithInitialStock(
  input: CreateProductWithInitialStockInput
) {
  const costCents = toCents(input.costPrice);
  const sellCents = toCents(input.sellingPrice);
  const minStockCents = toCents(input.minStockLevel ?? "5.00");
  const initialQtyMillis = toMillis(input.initialQuantity ?? "0.000");

  if (costCents < 0n || sellCents < 0n) {
    throw new Error("سعر التكلفة وسعر البيع لا يمكن أن يكونا سالبين.");
  }
  if (initialQtyMillis < 0n) {
    throw new Error("الرصيد الافتتاحي لا يمكن أن يكون سالباً.");
  }

  return db.transaction(async (tx) => {
    const [createdProduct] = await tx
      .insert(products)
      .values({
        sku: input.sku.trim(),
        barcode: input.barcode?.trim() || null,
        oemNumber: input.oemNumber?.trim() || null,
        name: input.name.trim(),
        productType: input.isOil ? "oil" : "spare_part",
        categoryId: input.categoryId ?? null,
        brand: input.brand?.trim() || null,
        viscosityGrade: input.isOil ? input.viscosityGrade?.trim() || null : null,
        volumeLiters:
          input.isOil && input.volumeLiters !== undefined && input.volumeLiters !== null
            ? fromCents(toCents(input.volumeLiters))
            : null,
        unit: input.unit?.trim() || (input.isOil ? "liter" : "piece"),
        costPrice: fromCents(costCents),
        sellingPrice: fromCents(sellCents),
        minStockAlert: fromCents(minStockCents),
        isActive: true,
      })
      .returning();

    const [stockRow] = await tx
      .insert(warehouseStock)
      .values({
        warehouseId: input.warehouseId,
        productId: createdProduct.id,
        quantity: fromMillis(initialQtyMillis),
        shelfLocation: input.shelfLocation?.trim() || null,
      })
      .returning();

    if (initialQtyMillis > 0n) {
      await tx.insert(stockMovements).values({
        warehouseId: input.warehouseId,
        productId: createdProduct.id,
        movementType: "adjustment",
        quantityChange: fromMillis(initialQtyMillis),
        quantityAfter: fromMillis(initialQtyMillis),
        referenceType: "opening_stock",
        referenceId: createdProduct.id,
        notes: `رصيد افتتاحي عند إنشاء الصنف (${createdProduct.sku})`,
        createdByUserId: input.createdByUserId ?? null,
      });
    }

    return {
      product: createdProduct,
      stock: stockRow,
    };
  });
}
