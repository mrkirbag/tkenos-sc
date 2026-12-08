import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createId } from '@/lib/utils/id';
import { createTestUser, setupTestDatabase, teardownTestDatabase } from '@/test/db';

describe('reporte de inventario vendido (desglose de combos, recetas, sabores y extras)', () => {
  let userId = '';
  let cashRegisterId = '';
  let tableId = '';
  let insumoTeqQuesoId = '';
  let insumoTeqBocadilloId = '';
  let insumoCajaId = '';
  let insumoSalsaExtraId = '';
  let combo24Id = '';
  let comboMixtoId = '';
  let extraSalsaMenuId = '';

  beforeAll(async () => {
    await setupTestDatabase();
    const { getDb } = await import('@/lib/db/client');
    const db = getDb();

    userId = await createTestUser(db, 'admin-rep-inv', 'pass', 'admin');

    cashRegisterId = createId();
    await db.execute({
      sql: `INSERT INTO cash_registers (id, opened_by, initial_balance, status)
            VALUES (?, ?, 100000, 'open')`,
      args: [cashRegisterId, userId],
    });

    tableId = createId();
    await db.execute({
      sql: `INSERT INTO tables (id, number, capacity, status) VALUES (?, '21', 4, 'libre')`,
      args: [tableId],
    });

    const { createInventoryItem } = await import('@/lib/db/inventory');
    const { createCatalogProduct } = await import('@/lib/db/products');

    const invQueso = await createInventoryItem({
      name: 'Tequeño Crudo Queso',
      category: 'tequenos',
      unit: 'unidades',
      stock: 500,
      min_stock: 20,
      userId,
    });
    insumoTeqQuesoId = invQueso.id;

    const invBocadillo = await createInventoryItem({
      name: 'Tequeño Crudo Bocadillo',
      category: 'tequenos',
      unit: 'unidades',
      stock: 500,
      min_stock: 20,
      userId,
    });
    insumoTeqBocadilloId = invBocadillo.id;

    const invCaja = await createInventoryItem({
      name: 'Caja Grande',
      category: 'paqueteria',
      unit: 'unidades',
      stock: 200,
      min_stock: 10,
      userId,
    });
    insumoCajaId = invCaja.id;

    const invSalsa = await createInventoryItem({
      name: 'Salsa Ajo Tarro',
      category: 'toppings',
      unit: 'unidades',
      stock: 100,
      min_stock: 5,
      userId,
    });
    insumoSalsaExtraId = invSalsa.id;

    // 1. Combo de 24 tequeños (receta fija: 24 tequeños queso + 1 caja)
    const c24 = await createCatalogProduct({
      name: 'Combo 24 Tequeños',
      price: 45000,
      category: 'combosmixtos',
      inventory_items: [
        { inventory_product_id: insumoTeqQuesoId, units: 24 },
        { inventory_product_id: insumoCajaId, units: 1 },
      ],
    });
    combo24Id = c24.id;

    // 2. Combo mixto con sabores fijos (5 Queso + 5 Bocadillo + 1 Caja)
    const cMix = await createCatalogProduct({
      name: 'Combo 10 Mixto',
      price: 25000,
      category: 'combosmixtos',
      inventory_items: [{ inventory_product_id: insumoCajaId, units: 1 }],
      flavor_groups: [
        {
          id: 'cf_q',
          name: 'Queso',
          units: 5,
          required: true,
          allow_half_and_half: false,
          options: [{ id: 'opt_q', name: 'Queso', inventory_product_id: insumoTeqQuesoId }],
        },
        {
          id: 'cf_b',
          name: 'Bocadillo',
          units: 5,
          required: true,
          allow_half_and_half: false,
          options: [{ id: 'opt_b', name: 'Bocadillo', inventory_product_id: insumoTeqBocadilloId }],
        },
      ],
    });
    comboMixtoId = cMix.id;

    // 3. Adicional (Salsa extra) vinculado a inventario
    const extraId = createId();
    await db.execute({
      sql: `INSERT INTO products (id, name, price, category, requires_inventory, active, inventory_product_id, inventory_units_per_sale)
            VALUES (?, 'Salsa Extra', 3000, 'adicionales', 0, 1, ?, 1)`,
      args: [extraId, insumoSalsaExtraId],
    });
    extraSalsaMenuId = extraId;
  }, 30000);

  afterAll(async () => {
    const { resetDbClient } = await import('@/lib/db/client');
    resetDbClient();
    teardownTestDatabase();
  });

  it('expande combos, sabores, recetas y adicionales en unidades reales de inventario vendidas', async () => {
    const { createOrderForTable, createDeliveryOrder, addOrderItem, payOrder, cancelOrder } =
      await import('@/lib/db/orders');
    const { getInventorySalesReport } = await import('@/lib/db/reports');

    // Orden 1 (mesa, pagada): 2x Combo 24 Tequeños (48 teq queso + 2 cajas) + 1x Salsa Extra
    const order1 = await createOrderForTable(tableId, userId);
    await addOrderItem(
      order1.id,
      { productId: combo24Id, quantity: 2, adicionalIds: [extraSalsaMenuId] },
      userId,
    );
    await payOrder(order1.id, cashRegisterId, [{ payment_method: 'efectivo', amount_cop: 96000 }]);

    // Orden 2 (para llevar, pagada): 3x Combo 10 Mixto (15 teq queso + 15 teq bocadillo + 3 cajas)
    const order2 = await createDeliveryOrder(userId, {
      order_type: 'para_llevar',
      customer_name: 'Cliente Reporte',
      customer_phone: '3001112233',
    });
    await addOrderItem(order2.id, { productId: comboMixtoId, quantity: 3 }, userId);
    await payOrder(order2.id, cashRegisterId, [{ payment_method: 'efectivo', amount_cop: 75000 }]);

    // Orden 3 (cancelada, NO debe contar en el reporte)
    const order3 = await createDeliveryOrder(userId, {
      order_type: 'para_llevar',
      customer_name: 'Cliente Cancelado',
      customer_phone: '3001112244',
    });
    await addOrderItem(order3.id, { productId: combo24Id, quantity: 5 }, userId);
    await cancelOrder(order3.id, userId);

    const report = await getInventorySalesReport();

    // Tequeño Queso: (2 * 24) + (3 * 5) = 48 + 15 = 63
    const queso = report.items.find((i) => i.product_id === insumoTeqQuesoId);
    expect(queso?.units_sold).toBe(63);
    expect(queso?.order_count).toBe(2);

    // Tequeño Bocadillo: 3 * 5 = 15
    const bocadillo = report.items.find((i) => i.product_id === insumoTeqBocadilloId);
    expect(bocadillo?.units_sold).toBe(15);
    expect(bocadillo?.order_count).toBe(1);

    // Caja Grande: 2 + 3 = 5
    const caja = report.items.find((i) => i.product_id === insumoCajaId);
    expect(caja?.units_sold).toBe(5);

    // Salsa Ajo Tarro (adicional x2 combos): 2
    const salsa = report.items.find((i) => i.product_id === insumoSalsaExtraId);
    expect(salsa?.units_sold).toBe(2);

    expect(report.summary.order_count).toBe(2);
    expect(report.summary.distinct_items).toBe(4);
    expect(report.summary.total_units_sold).toBe(63 + 15 + 5 + 2);
  });
});
