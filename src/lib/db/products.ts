import { createId } from '@/lib/utils/id';

import { categoryExists, isValidMenuCategory } from './categories';
import { db } from './client';
import { ensureMigrations } from './init';
import { getInventoryItemById } from './inventory';
import { deleteImageByUrl } from '@/lib/uploadthing/server';
import type { SqlArgs } from './sql';
import type { Product, ProductFlavorGroup, ProductInventoryItem } from './types';

export type CatalogProduct = {
  id: string;
  name: string;
  price: number;
  category: string;
  image_url: string | null;
  description: string | null;
  active: boolean;
  inventory_product_id: string | null;
  inventory_units_per_sale: number;
  inventory_items?: ProductInventoryItem[] | null;
  inventory_item_name: string | null;
  flavor_groups?: ProductFlavorGroup[] | null;
  stock?: number | null;
  has_inventory?: boolean;
};

const CATALOG_COLUMNS = `
  p.id,
  p.name,
  p.price,
  p.category,
  p.image_url,
  p.description,
  p.active,
  p.inventory_product_id,
  p.inventory_units_per_sale,
  p.inventory_items,
  p.flavor_groups,
  inv.name AS inventory_item_name,
  inv_stock.stock AS inventory_stock
`;

const CATALOG_FROM = `
  FROM products p
  LEFT JOIN products inv ON inv.id = p.inventory_product_id AND inv.requires_inventory = 1
  LEFT JOIN inventory inv_stock ON inv_stock.product_id = p.inventory_product_id
`;

export function parseInventoryItems(raw: unknown): ProductInventoryItem[] | null {
  if (!raw) return null;
  let parsed = raw;
  if (typeof raw === 'string') {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(parsed)) return null;
  const items: ProductInventoryItem[] = [];
  for (const it of parsed) {
    if (
      it &&
      typeof it === 'object' &&
      typeof (it as Record<string, unknown>).inventory_product_id === 'string' &&
      (it as Record<string, unknown>).inventory_product_id
    ) {
      items.push({
        inventory_product_id: String((it as Record<string, unknown>).inventory_product_id).trim(),
        units: Math.max(1, Number((it as Record<string, unknown>).units) || 1),
      });
    }
  }
  return items.length > 0 ? items : null;
}

export function parseFlavorGroups(raw: unknown): ProductFlavorGroup[] | null {
  if (!raw) return null;
  if (Array.isArray(raw)) return raw as ProductFlavorGroup[];
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? (parsed as ProductFlavorGroup[]) : null;
    } catch {
      return null;
    }
  }
  return null;
}

export async function populateInventoryItemsStock<
  T extends {
    inventory_items?: ProductInventoryItem[] | null;
    flavor_groups?: ProductFlavorGroup[] | null;
    inventory_product_id?: string | null;
    inventory_units_per_sale?: number;
    stock?: number | null;
    has_inventory?: boolean;
  },
>(products: T[]): Promise<void> {
  const neededProductIds = new Set<string>();
  for (const p of products) {
    if (p.inventory_items && p.inventory_items.length > 0) {
      for (const it of p.inventory_items) {
        if (it.inventory_product_id) neededProductIds.add(it.inventory_product_id);
      }
    }
    if (p.flavor_groups && p.flavor_groups.length > 0) {
      for (const fg of p.flavor_groups) {
        const invId = fg.options?.[0]?.inventory_product_id;
        if (invId) neededProductIds.add(invId);
      }
    }
  }

  if (neededProductIds.size === 0) return;

  const ids = Array.from(neededProductIds);
  const placeholders = ids.map(() => '?').join(', ');
  const result = await db.execute({
    sql: `SELECT product_id, stock FROM inventory WHERE product_id IN (${placeholders})`,
    args: ids,
  });

  const stockMap = new Map<string, number>();
  for (const row of result.rows) {
    stockMap.set(String(row.product_id), Number(row.stock ?? 0));
  }

  for (const p of products) {
    const requiredByInvId = new Map<string, number>();

    if (p.inventory_items && p.inventory_items.length > 0) {
      for (const item of p.inventory_items) {
        if (!item.inventory_product_id) continue;
        const units = Math.max(1, item.units || 1);
        requiredByInvId.set(
          item.inventory_product_id,
          (requiredByInvId.get(item.inventory_product_id) ?? 0) + units,
        );
      }
    }

    if (p.flavor_groups && p.flavor_groups.length > 0) {
      for (const fg of p.flavor_groups) {
        const invId = fg.options?.[0]?.inventory_product_id;
        if (!invId) continue;
        const units = Math.max(1, fg.units || 1);
        requiredByInvId.set(invId, (requiredByInvId.get(invId) ?? 0) + units);
      }
    }

    if (requiredByInvId.size > 0) {
      let minPossible: number | null = null;
      for (const [invId, units] of requiredByInvId.entries()) {
        const currentStock = stockMap.get(invId) ?? 0;
        const possible = Math.floor(currentStock / units);
        minPossible = minPossible === null ? possible : Math.min(minPossible, possible);
      }
      p.stock = Math.max(0, minPossible ?? 0);
      p.has_inventory = true;
    }
  }
}

function mapProduct(row: Record<string, unknown>): CatalogProduct {
  const inventoryItems = parseInventoryItems(row.inventory_items);
  const hasInventory = Boolean((inventoryItems && inventoryItems.length > 0) || row.inventory_product_id);
  let stock: number | null = null;
  if (hasInventory) {
    const rawStock = row.inventory_stock !== null && row.inventory_stock !== undefined
      ? Number(row.inventory_stock)
      : 0;
    const unitsPerSale = Number(row.inventory_units_per_sale ?? 1);
    const ratio = Math.max(1, unitsPerSale);
    stock = Math.max(0, Math.floor(rawStock / ratio));
  }

  return {
    id: String(row.id),
    name: String(row.name),
    price: Number(row.price),
    category: String(row.category),
    image_url: row.image_url ? String(row.image_url) : null,
    description: row.description ? String(row.description) : null,
    active: Boolean(row.active),
    inventory_product_id: row.inventory_product_id ? String(row.inventory_product_id) : null,
    inventory_units_per_sale: Number(row.inventory_units_per_sale ?? 1),
    inventory_items: inventoryItems,
    inventory_item_name: row.inventory_item_name ? String(row.inventory_item_name) : null,
    flavor_groups: parseFlavorGroups(row.flavor_groups),
    stock,
    has_inventory: hasInventory,
  };
}

function mapMenuProduct(row: Record<string, unknown>): Product {
  const inventoryItems = parseInventoryItems(row.inventory_items);
  const hasInventory = Boolean(
    (inventoryItems && inventoryItems.length > 0) || row.inventory_product_id || row.requires_inventory,
  );
  let stock: number | null = null;
  if (hasInventory) {
    const rawStock = row.inventory_stock !== null && row.inventory_stock !== undefined
      ? Number(row.inventory_stock)
      : 0;
    const unitsPerSale = Number(row.inventory_units_per_sale ?? 1);
    const ratio = Math.max(1, unitsPerSale);
    stock = Math.max(0, Math.floor(rawStock / ratio));
  }

  return {
    id: String(row.id),
    name: String(row.name),
    price: Number(row.price),
    category: String(row.category),
    image_url: row.image_url ? String(row.image_url) : null,
    description: row.description ? String(row.description) : null,
    requires_inventory: Boolean(row.requires_inventory),
    active: Boolean(row.active),
    inventory_product_id: row.inventory_product_id ? String(row.inventory_product_id) : null,
    inventory_units_per_sale: Number(row.inventory_units_per_sale ?? 1),
    inventory_items: inventoryItems,
    flavor_groups: parseFlavorGroups(row.flavor_groups),
    stock,
    has_inventory: hasInventory,
  };
}

export type MenuInventoryLink = {
  requires_inventory: boolean;
  inventory_product_id: string | null;
  inventory_units_per_sale: number;
  inventory_items?: ProductInventoryItem[] | null;
  flavor_groups?: ProductFlavorGroup[] | null;
};

export { isValidMenuCategory };

export async function getMenuProductInventoryLink(
  productId: string,
): Promise<MenuInventoryLink | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `
      SELECT requires_inventory, inventory_product_id, inventory_units_per_sale, inventory_items, flavor_groups
      FROM products
      WHERE id = ?
      LIMIT 1
    `,
    args: [productId],
  });

  if (result.rows.length === 0) return null;

  const row = result.rows[0] as Record<string, unknown>;
  let flavorGroups: ProductFlavorGroup[] | null = null;
  if (row.flavor_groups) {
    try {
      flavorGroups = typeof row.flavor_groups === 'string' ? JSON.parse(row.flavor_groups) : (row.flavor_groups as ProductFlavorGroup[]);
    } catch {
      flavorGroups = null;
    }
  }

  const inventoryItems = parseInventoryItems(row.inventory_items);

  return {
    requires_inventory: Boolean(row.requires_inventory),
    inventory_product_id: row.inventory_product_id ? String(row.inventory_product_id) : null,
    inventory_units_per_sale: Number(row.inventory_units_per_sale ?? 1),
    inventory_items: inventoryItems,
    flavor_groups: flavorGroups,
  };
}

export async function validateInventoryConfiguration(
  category: string,
  inventoryItems?: ProductInventoryItem[] | null,
  legacyInventoryProductId?: string | null,
  legacyUnitsPerSale?: number,
  allowExistingCategory = false,
): Promise<{
  inventory_items: ProductInventoryItem[] | null;
  inventory_product_id: string | null;
  inventory_units_per_sale: number;
}> {
  const validMenu = await isValidMenuCategory(category);
  if (!validMenu && !(allowExistingCategory && (await categoryExists(category)))) {
    throw new Error('Categoría inválida');
  }

  if (inventoryItems && inventoryItems.length > 0) {
    const validated: ProductInventoryItem[] = [];
    for (const item of inventoryItems) {
      if (!item.inventory_product_id) continue;
      const exists = await getInventoryItemById(item.inventory_product_id);
      if (!exists) {
        throw new Error('Uno de los insumos seleccionados no existe en el inventario');
      }
      const units = Math.max(1, Math.floor(Number(item.units) || 1));
      validated.push({
        inventory_product_id: item.inventory_product_id,
        units,
      });
    }
    if (validated.length > 0) {
      return {
        inventory_items: validated,
        inventory_product_id: validated[0].inventory_product_id,
        inventory_units_per_sale: validated[0].units,
      };
    }
  }

  if (legacyInventoryProductId) {
    const exists = await getInventoryItemById(legacyInventoryProductId);
    if (!exists) {
      throw new Error('El ítem de inventario seleccionado no existe');
    }
    const units = Math.max(1, Math.floor(Number(legacyUnitsPerSale) || 1));
    return {
      inventory_items: [{ inventory_product_id: legacyInventoryProductId, units }],
      inventory_product_id: legacyInventoryProductId,
      inventory_units_per_sale: units,
    };
  }

  return {
    inventory_items: null,
    inventory_product_id: null,
    inventory_units_per_sale: 1,
  };
}

export async function listCatalogProducts(category?: string): Promise<CatalogProduct[]> {
  await ensureMigrations();
  const sql = category
    ? `SELECT ${CATALOG_COLUMNS} ${CATALOG_FROM}
       WHERE p.requires_inventory = 0 AND p.category = ?
       ORDER BY p.category ASC, p.name ASC`
    : `SELECT ${CATALOG_COLUMNS} ${CATALOG_FROM}
       WHERE p.requires_inventory = 0
       ORDER BY p.category ASC, p.name ASC`;

  const result = await db.execute({
    sql,
    args: category ? [category] : [],
  });

  const products = result.rows.map((row) => mapProduct(row as Record<string, unknown>));
  await populateInventoryItemsStock(products);
  return products;
}

export async function getCatalogProductById(id: string): Promise<CatalogProduct | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `SELECT ${CATALOG_COLUMNS} ${CATALOG_FROM}
          WHERE p.id = ? AND p.requires_inventory = 0 LIMIT 1`,
    args: [id],
  });

  if (result.rows.length === 0) return null;
  const product = mapProduct(result.rows[0] as Record<string, unknown>);
  await populateInventoryItemsStock([product]);
  return product;
}

export async function getProductByName(
  name: string,
  requiresInventory: boolean,
): Promise<CatalogProduct | null> {
  const result = await db.execute({
    sql: `SELECT ${CATALOG_COLUMNS} ${CATALOG_FROM}
          WHERE LOWER(p.name) = LOWER(?) AND p.requires_inventory = ? LIMIT 1`,
    args: [name, requiresInventory ? 1 : 0],
  });

  if (result.rows.length === 0) return null;
  return mapProduct(result.rows[0] as Record<string, unknown>);
}

export async function countProductInOrders(productId: string): Promise<number> {
  const result = await db.execute({
    sql: 'SELECT COUNT(*) AS count FROM order_items WHERE product_id = ?',
    args: [productId],
  });

  return Number(result.rows[0].count);
}

type CreateCatalogProductInput = {
  name: string;
  price: number;
  category: string;
  image_url?: string | null;
  description?: string | null;
  inventory_product_id?: string | null;
  inventory_units_per_sale?: number;
  inventory_items?: ProductInventoryItem[] | null;
  flavor_groups?: ProductFlavorGroup[] | null;
};

export async function createCatalogProduct(
  input: CreateCatalogProductInput,
): Promise<CatalogProduct> {
  const inventoryConfig = await validateInventoryConfiguration(
    input.category,
    input.inventory_items,
    input.inventory_product_id,
    input.inventory_units_per_sale,
  );

  const id = createId();

  await db.execute({
    sql: `
      INSERT INTO products (
        id, name, price, category, image_url, description, requires_inventory, active,
        inventory_product_id, inventory_units_per_sale, inventory_items, flavor_groups
      )
      VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?, ?, ?)
    `,
    args: [
      id,
      input.name,
      input.price,
      input.category,
      input.image_url ?? null,
      input.description ?? null,
      inventoryConfig.inventory_product_id,
      inventoryConfig.inventory_units_per_sale,
      inventoryConfig.inventory_items ? JSON.stringify(inventoryConfig.inventory_items) : null,
      input.flavor_groups ? JSON.stringify(input.flavor_groups) : null,
    ],
  });

  const product = await getCatalogProductById(id);
  if (!product) throw new Error('No se pudo crear el producto');
  return product;
}

type UpdateCatalogProductInput = {
  name?: string;
  price?: number;
  category?: string;
  image_url?: string | null;
  description?: string | null;
  active?: boolean;
  inventory_product_id?: string | null;
  inventory_units_per_sale?: number;
  inventory_items?: ProductInventoryItem[] | null;
  flavor_groups?: ProductFlavorGroup[] | null;
};

export async function updateCatalogProduct(
  id: string,
  input: UpdateCatalogProductInput,
): Promise<CatalogProduct | null> {
  const current = await getCatalogProductById(id);
  if (!current) return null;

  const nextCategory = input.category ?? current.category;
  const fields: string[] = [];
  const args: SqlArgs = [];

  if (input.name !== undefined) {
    fields.push('name = ?');
    args.push(input.name);
  }

  if (input.price !== undefined) {
    fields.push('price = ?');
    args.push(input.price);
  }

  if (input.category !== undefined) {
    fields.push('category = ?');
    args.push(input.category);
  }

  if (input.flavor_groups !== undefined) {
    fields.push('flavor_groups = ?');
    args.push(input.flavor_groups ? JSON.stringify(input.flavor_groups) : null);
  }

  if (input.image_url !== undefined) {
    if (current.image_url && current.image_url !== input.image_url) {
      deleteImageByUrl(current.image_url).catch(console.error);
    }
    fields.push('image_url = ?');
    args.push(input.image_url);
  }

  if (input.description !== undefined) {
    fields.push('description = ?');
    args.push(input.description);
  }

  if (input.active !== undefined) {
    fields.push('active = ?');
    args.push(input.active ? 1 : 0);
  }

  const inventoryTouched =
    input.inventory_items !== undefined ||
    input.inventory_product_id !== undefined ||
    input.inventory_units_per_sale !== undefined;

  if (inventoryTouched) {
    const rawItems = input.inventory_items !== undefined ? input.inventory_items : current.inventory_items;
    const rawProductId = input.inventory_product_id !== undefined ? input.inventory_product_id : current.inventory_product_id;
    const rawUnits = input.inventory_units_per_sale !== undefined ? input.inventory_units_per_sale : current.inventory_units_per_sale;

    const inventoryConfig = await validateInventoryConfiguration(
      nextCategory,
      rawItems,
      rawProductId,
      rawUnits,
      input.category === undefined || input.category === current.category,
    );

    fields.push('inventory_product_id = ?');
    args.push(inventoryConfig.inventory_product_id);
    fields.push('inventory_units_per_sale = ?');
    args.push(inventoryConfig.inventory_units_per_sale);
    fields.push('inventory_items = ?');
    args.push(inventoryConfig.inventory_items ? JSON.stringify(inventoryConfig.inventory_items) : null);
  }

  if (fields.length === 0) {
    return current;
  }

  await db.execute({
    sql: `UPDATE products SET ${fields.join(', ')} WHERE id = ? AND requires_inventory = 0`,
    args: [...args, id],
  });

  return getCatalogProductById(id);
}

export async function deleteCatalogProduct(id: string): Promise<boolean> {
  const current = await getCatalogProductById(id);

  const result = await db.execute({
    sql: 'DELETE FROM products WHERE id = ? AND requires_inventory = 0',
    args: [id],
  });

  const success = result.rowsAffected > 0;
  
  if (success && current?.image_url) {
    deleteImageByUrl(current.image_url).catch(console.error);
  }

  return success;
}

/** Productos del menú por IDs para comandas del panel (incluye productos/categorías ocultos al público). */
export async function getPanelMenuProductsByIds(ids: string[]): Promise<Product[]> {
  await ensureMigrations();
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.id IN (${placeholders}) AND p.requires_inventory = 0`,
    args: uniqueIds,
  });

  const products = result.rows.map((row) => mapMenuProduct(row as Record<string, unknown>));
  await populateInventoryItemsStock(products);
  return products;
}

/** Producto del menú por ID para comandas del panel (incluye productos/categorías ocultos al público). */
export async function getPanelMenuProductById(id: string): Promise<Product | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.id = ? AND p.requires_inventory = 0
          LIMIT 1`,
    args: [id],
  });

  if (result.rows.length === 0) return null;
  const product = mapMenuProduct(result.rows[0] as Record<string, unknown>);
  await populateInventoryItemsStock([product]);
  return product;
}

/** Productos del menú para comandas del panel (incluye productos/categorías ocultos al público). */
export async function listPanelMenuProducts(): Promise<Product[]> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN categories c ON c.id = p.category
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.requires_inventory = 0
            AND (c.id IS NULL OR c.deleted_at IS NULL)
          ORDER BY p.category ASC, p.name ASC`,
    args: [],
  });

  const products = result.rows.map((row) => mapMenuProduct(row as Record<string, unknown>));
  await populateInventoryItemsStock(products);
  return products;
}

/** Productos activos del menú por IDs (para adicionales de comanda). */
export async function getActiveMenuProductsByIds(ids: string[]): Promise<Product[]> {
  await ensureMigrations();
  const uniqueIds = [...new Set(ids.filter(Boolean))];
  if (uniqueIds.length === 0) return [];

  const placeholders = uniqueIds.map(() => '?').join(', ');
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.id IN (${placeholders}) AND p.requires_inventory = 0 AND p.active = 1`,
    args: uniqueIds,
  });

  const products = result.rows.map((row) => mapMenuProduct(row as Record<string, unknown>));
  await populateInventoryItemsStock(products);
  return products;
}

/** Producto activo del menú por ID (para comandas). */
export async function getActiveMenuProductById(id: string): Promise<Product | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN categories c ON c.id = p.category
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.id = ? AND p.requires_inventory = 0 AND p.active = 1
            AND (c.id IS NULL OR (c.active = 1 AND c.deleted_at IS NULL))
          LIMIT 1`,
    args: [id],
  });

  if (result.rows.length === 0) return null;
  const product = mapMenuProduct(result.rows[0] as Record<string, unknown>);
  await populateInventoryItemsStock([product]);
  return product;
}

/** Productos activos del menú para comandas. */
export async function listActiveMenuProducts(): Promise<Product[]> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `SELECT p.id, p.name, p.price, p.category, p.image_url, p.description, p.requires_inventory, p.active,
                 p.inventory_product_id, p.inventory_units_per_sale, p.inventory_items, p.flavor_groups,
                 inv.stock AS inventory_stock
          FROM products p
          LEFT JOIN categories c ON c.id = p.category
          LEFT JOIN inventory inv ON inv.product_id = COALESCE(p.inventory_product_id, CASE WHEN p.requires_inventory = 1 THEN p.id ELSE NULL END)
          WHERE p.requires_inventory = 0 AND p.active = 1
            AND (c.id IS NULL OR (c.active = 1 AND c.deleted_at IS NULL))
          ORDER BY p.category ASC, p.name ASC`,
    args: [],
  });

  const products = result.rows.map((row) => mapMenuProduct(row as Record<string, unknown>));
  await populateInventoryItemsStock(products);
  return products;
}
