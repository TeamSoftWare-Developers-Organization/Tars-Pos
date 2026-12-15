import "dotenv/config";
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { eq, inArray } from "drizzle-orm";
import { db, pool } from "../../db";
import {
  products,
  stockMovements,
  warehouseStock,
  warehouses,
} from "../../db/schema";
import { createProductWithInitialStock } from "../../services/product-init.service";

describe("createProductWithInitialStock — اختبار التكامل على PostgreSQL", () => {
  let warehouseId: number;
  const createdProductIds: number[] = [];

  before(async () => {
    const mainWh = await db.query.warehouses.findFirst({
      where: eq(warehouses.code, "WH_MAIN"),
    });
    assert.ok(mainWh, "يجب وجود المخزن الرئيسي WH_MAIN (شغّل db:seed أولاً)");
    warehouseId = mainWh.id;
  });

  after(async () => {
    if (createdProductIds.length > 0) {
      await db
        .delete(stockMovements)
        .where(inArray(stockMovements.productId, createdProductIds));
      await db
        .delete(warehouseStock)
        .where(inArray(warehouseStock.productId, createdProductIds));
      await db
        .delete(products)
        .where(inArray(products.id, createdProductIds));
    }
    await pool.end();
  });

  it("1. إدراج زيت برصيد افتتاحي > 0 يهيّئ المخزن ويسجّل حركة adjustment في stock_movements", async () => {
    const { product, stock } = await createProductWithInitialStock({
      sku: "TEST-INIT-OIL-01",
      name: "TEST-زيت محرك 5W-30 اختبار تهيئة",
      isOil: true,
      viscosityGrade: "5W-30",
      volumeLiters: "4.00",
      unit: "liter",
      costPrice: "200.00",
      sellingPrice: "280.00",
      minStockLevel: "10.00",
      warehouseId,
      initialQuantity: "24.500",
      shelfLocation: "OIL-A1",
    });

    createdProductIds.push(product.id);

    assert.equal(product.productType, "oil");
    assert.equal(product.unit, "liter");
    assert.equal(stock.quantity, "24.500");
    assert.equal(stock.shelfLocation, "OIL-A1");

    const movements = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.productId, product.id));

    assert.equal(movements.length, 1);
    assert.equal(movements[0].movementType, "adjustment");
    assert.equal(movements[0].quantityChange, "24.500");
    assert.equal(movements[0].quantityAfter, "24.500");
    assert.equal(movements[0].referenceType, "opening_stock");
  });

  it("2. إدراج قطعة غيار برصيد افتتاحي 0.000 يهيّئ المخزن دون تسجيل حركة في stock_movements", async () => {
    const { product, stock } = await createProductWithInitialStock({
      sku: "TEST-INIT-SP-01",
      name: "TEST-فلتر هواء أصلي اختبار تهيئة",
      isOil: false,
      oemNumber: "17801-0T030",
      unit: "piece",
      costPrice: "90.00",
      sellingPrice: "130.00",
      warehouseId,
      initialQuantity: "0.000",
    });

    createdProductIds.push(product.id);

    assert.equal(product.productType, "spare_part");
    assert.equal(product.oemNumber, "17801-0T030");
    assert.equal(stock.quantity, "0.000");

    const movements = await db
      .select()
      .from(stockMovements)
      .where(eq(stockMovements.productId, product.id));

    assert.equal(movements.length, 0);
  });
});
