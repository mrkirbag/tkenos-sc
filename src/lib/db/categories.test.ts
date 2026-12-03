import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createTestUser, setupTestDatabase, teardownTestDatabase } from '@/test/db';

describe('categorías editables en BD con borrado lógico', () => {
  let userId = '';

  beforeAll(async () => {
    await setupTestDatabase();
    const { getDb } = await import('@/lib/db/client');
    userId = await createTestUser(getDb(), 'admin-cats', 'pass', 'admin');
  });

  afterAll(async () => {
    const { resetDbClient } = await import('@/lib/db/client');
    resetDbClient();
    teardownTestDatabase();
  });

  it('siembra automáticamente las categorías actuales de catálogo e inventario', async () => {
    const { listCategories, isValidMenuCategory, isValidInventoryCategory } = await import(
      '@/lib/db/categories'
    );

    const menuCats = await listCategories({ scope: 'menu' });
    const invCats = await listCategories({ scope: 'inventory' });

    expect(menuCats.some((c) => c.id === 'tkelunch' && c.name === 'Tke Lunch')).toBe(true);
    expect(menuCats.some((c) => c.id === 'paqueteria')).toBe(false);
    expect(invCats.some((c) => c.id === 'paqueteria' && c.name === 'Paquetería')).toBe(true);

    expect(await isValidMenuCategory('tkelunch')).toBe(true);
    expect(await isValidMenuCategory('paqueteria')).toBe(false);
    expect(await isValidInventoryCategory('paqueteria')).toBe(true);
  });

  it('permite crear, editar, eliminar lógicamente y restaurar una categoría', async () => {
    const {
      createCategory,
      updateCategory,
      softDeleteCategory,
      restoreCategory,
      listCategories,
      isValidMenuCategory,
      isValidInventoryCategory,
    } = await import('@/lib/db/categories');

    const created = await createCategory({
      name: 'Postres Especiales',
      show_in_menu: true,
      show_in_inventory: true,
    });

    expect(created.id).toBe('postresespeciales');
    expect(created.show_in_menu).toBe(true);
    expect(created.show_in_inventory).toBe(true);
    expect(created.deleted_at).toBeNull();

    const updated = await updateCategory(created.id, {
      name: 'Postres Gourmet',
      show_in_inventory: false,
    });

    expect(updated.name).toBe('Postres Gourmet');
    expect(updated.show_in_inventory).toBe(false);
    expect(await isValidMenuCategory(created.id)).toBe(true);
    expect(await isValidInventoryCategory(created.id)).toBe(false);

    const deleted = await softDeleteCategory(created.id);
    expect(deleted.deleted_at).not.toBeNull();
    expect(await isValidMenuCategory(created.id)).toBe(false);

    const active = await listCategories();
    expect(active.some((c) => c.id === created.id)).toBe(false);

    const withDeleted = await listCategories({ includeDeleted: true });
    expect(withDeleted.some((c) => c.id === created.id)).toBe(true);

    const restored = await restoreCategory(created.id);
    expect(restored.deleted_at).toBeNull();
    expect(await isValidMenuCategory(created.id)).toBe(true);
  });

  it('impide borrar lógicamente una categoría si tiene productos o insumos vinculados', async () => {
    const { createCategory, softDeleteCategory } = await import('@/lib/db/categories');
    const { createCatalogProduct, updateCatalogProduct } = await import('@/lib/db/products');
    const { createInventoryItem } = await import('@/lib/db/inventory');

    const cat = await createCategory({
      name: 'Promos Temporales',
      show_in_menu: true,
      show_in_inventory: true,
    });

    const prod = await createCatalogProduct({
      name: 'Promo 1',
      price: 15000,
      category: cat.id,
    });

    await expect(softDeleteCategory(cat.id)).rejects.toThrow(/vinculados/i);

    // Reasignar producto a otra categoría
    await updateCatalogProduct(prod.id, { category: 'tkelunch' });

    // Crear insumo en esa categoría
    const inv = await createInventoryItem({
      name: 'Caja Promo',
      category: cat.id,
      unit: 'unidades',
      stock: 10,
      min_stock: 2,
      userId,
    });
    expect(inv.category).toBe(cat.id);

    await expect(softDeleteCategory(cat.id)).rejects.toThrow(/vinculados/i);
  });

  it('permite desactivar y reactivar una categoría con productos vinculados ocultándolos del menú', async () => {
    const { createCategory, updateCategory } = await import('@/lib/db/categories');
    const {
      createCatalogProduct,
      getActiveMenuProductById,
      getPanelMenuProductById,
      listActiveMenuProducts,
      listCatalogProducts,
      listPanelMenuProducts,
      updateCatalogProduct,
    } = await import('@/lib/db/products');
    const { addOrderItem, createDeliveryOrder, createPublicOrderWithItems } = await import(
      '@/lib/db/orders'
    );

    const tempCat = await createCategory({
      name: 'Especial Navidad',
      show_in_menu: true,
      show_in_inventory: false,
    });

    const tempProd = await createCatalogProduct({
      name: 'Hallaca Tequeño',
      price: 22000,
      category: tempCat.id,
    });

    expect((await listActiveMenuProducts()).some((p) => p.id === tempProd.id)).toBe(true);
    expect(await getActiveMenuProductById(tempProd.id)).not.toBeNull();

    // Desactivar categoría (sin borrar ni reasignar productos)
    const hidden = await updateCategory(tempCat.id, { active: false });
    expect(hidden.active).toBe(false);

    // Ya no sale en tienda/menú público ni en pedidos públicos, pero SÍ sale en panel y comandas
    expect((await listActiveMenuProducts()).some((p) => p.id === tempProd.id)).toBe(false);
    expect(await getActiveMenuProductById(tempProd.id)).toBeNull();
    expect((await listPanelMenuProducts()).some((p) => p.id === tempProd.id)).toBe(true);
    expect(await getPanelMenuProductById(tempProd.id)).not.toBeNull();
    expect((await listCatalogProducts()).some((p) => p.id === tempProd.id)).toBe(true);

    // En pedido público no se puede pedir
    await expect(
      createPublicOrderWithItems(userId, {
        order_type: 'para_llevar',
        customer_name: 'Cliente Web',
        customer_phone: '3001112233',
        items: [{ productId: tempProd.id, quantity: 1 }],
      }),
    ).rejects.toThrow();

    // En comanda del panel SÍ se puede agregar aunque la categoría y/o el producto estén ocultos al público
    await updateCatalogProduct(tempProd.id, { active: false });
    expect((await listPanelMenuProducts()).some((p) => p.id === tempProd.id)).toBe(true);
    const panelOrder = await createDeliveryOrder(userId, {
      order_type: 'para_llevar',
      customer_name: 'Pedido Interno',
      customer_phone: '3009998877',
    });
    const addedItem = await addOrderItem(
      panelOrder.id,
      { productId: tempProd.id, quantity: 1 },
      userId,
    );
    expect(addedItem.product_id).toBe(tempProd.id);

    // Reactivar categoría y producto desde el panel
    await updateCatalogProduct(tempProd.id, { active: true });
    const restored = await updateCategory(tempCat.id, { active: true });
    expect(restored.active).toBe(true);
    expect((await listActiveMenuProducts()).some((p) => p.id === tempProd.id)).toBe(true);
    expect(await getActiveMenuProductById(tempProd.id)).not.toBeNull();
  });
});
