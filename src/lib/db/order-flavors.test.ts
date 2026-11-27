import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestUser, setupTestDatabase, teardownTestDatabase } from '@/test/db';
import { createId } from '@/lib/utils/id';
import type { ProductFlavorGroup } from '@/lib/db/types';

import { formatFlavorLine } from '@/lib/orders/item-flavors';

describe('combos con sabores fijos e inventario', () => {
  let userId = '';
  let tableId = '';
  let insumoTeqQuesoId = '';
  let insumoTeqBocadilloId = '';
  let insumoPastCarneId = '';
  let comboProductId = '';

  beforeAll(async () => {
    await setupTestDatabase();

    const { getDb } = await import('@/lib/db/client');
    const db = getDb();

    userId = await createTestUser(db, 'admin-combos', 'pass', 'admin');

    tableId = createId();
    await db.execute({
      sql: `INSERT INTO tables (id, number, capacity, status) VALUES (?, '10', 4, 'libre')`,
      args: [tableId],
    });

    // 1. Insumos en inventario
    insumoTeqQuesoId = createId();
    await db.execute({
      sql: `INSERT INTO products (id, name, price, category, requires_inventory, active)
            VALUES (?, 'Insumo Tequeño Queso', 0, 'tequenos', 1, 1)`,
      args: [insumoTeqQuesoId],
    });
    await db.execute({
      sql: `INSERT INTO inventory (product_id, stock, min_stock, unit) VALUES (?, 100, 10, 'unidad')`,
      args: [insumoTeqQuesoId],
    });

    insumoTeqBocadilloId = createId();
    await db.execute({
      sql: `INSERT INTO products (id, name, price, category, requires_inventory, active)
            VALUES (?, 'Insumo Tequeño Bocadillo con Queso', 0, 'tequenos', 1, 1)`,
      args: [insumoTeqBocadilloId],
    });
    await db.execute({
      sql: `INSERT INTO inventory (product_id, stock, min_stock, unit) VALUES (?, 100, 10, 'unidad')`,
      args: [insumoTeqBocadilloId],
    });

    insumoPastCarneId = createId();
    await db.execute({
      sql: `INSERT INTO products (id, name, price, category, requires_inventory, active)
            VALUES (?, 'Insumo Pastelito Carne', 0, 'pastelitos', 1, 1)`,
      args: [insumoPastCarneId],
    });
    await db.execute({
      sql: `INSERT INTO inventory (product_id, stock, min_stock, unit) VALUES (?, 50, 5, 'unidad')`,
      args: [insumoPastCarneId],
    });

    // 2. Combo product with fixed flavors
    const flavorGroups: ProductFlavorGroup[] = [
      {
        id: 'cf_bocadillo',
        name: 'Bocadillo con Queso',
        units: 10,
        required: true,
        allow_half_and_half: false,
        options: [
          { id: 'opt_bocadillo', name: 'Bocadillo con Queso', inventory_product_id: insumoTeqBocadilloId },
        ],
      },
      {
        id: 'cf_carne',
        name: 'Carne',
        units: 10,
        required: true,
        allow_half_and_half: false,
        options: [
          { id: 'opt_carne', name: 'Carne', inventory_product_id: insumoPastCarneId },
        ],
      },
    ];

    comboProductId = createId();
    await db.execute({
      sql: `INSERT INTO products (id, name, price, category, requires_inventory, active, flavor_groups)
            VALUES (?, 'Combo 1 (10 Tequeños + 10 Pastelitos)', 35000, 'combos', 0, 1, ?)`,
      args: [comboProductId, JSON.stringify(flavorGroups)],
    });
  });

  afterAll(async () => {
    const { resetDbClient } = await import('@/lib/db/client');
    resetDbClient();
    teardownTestDatabase();
  });

  it('calcula el stock del combo según sus sabores fijos en catálogo', async () => {
    const { getCatalogProductById } = await import('@/lib/db/products');
    const product = await getCatalogProductById(comboProductId);
    expect(product).not.toBeNull();
    expect(product?.has_inventory).toBe(true);
    // Bocadillo=100 / 10 = 10, Carne=50 / 10 = 5 -> bottleneck is 5
    expect(product?.stock).toBe(5);
  });

  it('descuenta el inventario exacto según los sabores fijos del combo sin selección del cliente', async () => {
    const { createOrderForTable, addOrderItem } = await import('@/lib/db/orders');
    const { getInventoryItemById } = await import('@/lib/db/inventory');

    const order = await createOrderForTable(tableId, userId);

    // Pedimos 2 combos sin enviar flavors desde el cliente
    // Debe resolver los sabores fijos del combo y descontar:
    // - 2 * 10 = 20 de Tequeño Bocadillo
    // - 2 * 10 = 20 de Pastelito Carne
    // - 0 de Tequeño Queso
    const item = await addOrderItem(
      order.id,
      {
        productId: comboProductId,
        quantity: 2,
      },
      userId,
    );

    expect(item.flavors).toBeDefined();
    expect(item.flavors?.length).toBe(2);
    expect(formatFlavorLine(item.flavors![0])).toBe('Bocadillo con Queso (10 uds)');
    expect(formatFlavorLine(item.flavors![1])).toBe('Carne (10 uds)');

    const stockQueso = await getInventoryItemById(insumoTeqQuesoId);
    expect(stockQueso?.stock).toBe(100); // Intacto

    const stockBocadillo = await getInventoryItemById(insumoTeqBocadilloId);
    expect(stockBocadillo?.stock).toBe(80); // 100 - 20 = 80

    const stockCarne = await getInventoryItemById(insumoPastCarneId);
    expect(stockCarne?.stock).toBe(30); // 50 - 20 = 30
  });

  it('al cancelar la orden restaura el inventario exacto de los sabores fijos', async () => {
    const { cancelOrder, getActiveOrderByTableId } = await import('@/lib/db/orders');
    const { getInventoryItemById } = await import('@/lib/db/inventory');

    const activeOrder = await getActiveOrderByTableId(tableId);
    expect(activeOrder).not.toBeNull();

    await cancelOrder(activeOrder!.id, userId);

    const stockBocadillo = await getInventoryItemById(insumoTeqBocadilloId);
    expect(stockBocadillo?.stock).toBe(100); // Restaurado

    const stockCarne = await getInventoryItemById(insumoPastCarneId);
    expect(stockCarne?.stock).toBe(50); // Restaurado
  });

  it('permite crear pedidos públicos (storefront/carrito) con sabores fijos y descuenta stock', async () => {
    const { createPublicOrderWithItems, listOrderItems } = await import('@/lib/db/orders');
    const { getInventoryItemById } = await import('@/lib/db/inventory');

    const { order, itemCount } = await createPublicOrderWithItems(userId, {
      order_type: 'delivery',
      customer_name: 'Carlos Cliente',
      customer_phone: '3001234567',
      delivery_address: 'Calle 10 # 5-20',
      items: [
        {
          productId: comboProductId,
          quantity: 1,
        },
      ],
    });

    expect(itemCount).toBe(1);
    expect(order.total).toBe(35000);

    const items = await listOrderItems(order.id);
    expect(items.length).toBe(1);
    expect(items[0].flavors?.length).toBe(2);
    expect(items[0].flavors?.[0].optionName).toBe('Bocadillo con Queso');
    expect(items[0].flavors?.[1].optionName).toBe('Carne');

    // Descontó 10 de Bocadillo y 10 de Carne
    const stockBocadillo = await getInventoryItemById(insumoTeqBocadilloId);
    expect(stockBocadillo?.stock).toBe(90); // 100 - 10 = 90

    const stockCarne = await getInventoryItemById(insumoPastCarneId);
    expect(stockCarne?.stock).toBe(40); // 50 - 10 = 40
  });
});
