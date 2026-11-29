import { db } from './client';
import { ensureMigrations } from './init';
import type { SqlArgs } from './sql';

export type Category = {
  id: string;
  name: string;
  show_in_menu: boolean;
  show_in_inventory: boolean;
  sort_order: number;
  active: boolean;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  /** Productos del catálogo (menú) vinculados a la categoría. */
  menu_product_count: number;
  /** Insumos de inventario vinculados a la categoría. */
  inventory_item_count: number;
};

export type CategoryScope = 'menu' | 'inventory';

export type ListCategoriesOptions = {
  includeDeleted?: boolean;
  includeInactive?: boolean;
  scope?: CategoryScope;
};

export type CategoryInput = {
  name: string;
  show_in_menu?: boolean;
  show_in_inventory?: boolean;
  sort_order?: number;
  active?: boolean;
};

export type CategoryUpdateInput = Partial<CategoryInput>;

const CATEGORY_SELECT = `
  SELECT
    c.id,
    c.name,
    c.show_in_menu,
    c.show_in_inventory,
    c.sort_order,
    c.active,
    c.deleted_at,
    c.created_at,
    c.updated_at,
    (SELECT COUNT(*) FROM products p WHERE p.category = c.id AND p.requires_inventory = 0) AS menu_product_count,
    (SELECT COUNT(*) FROM products p WHERE p.category = c.id AND p.requires_inventory = 1) AS inventory_item_count
  FROM categories c
`;

function mapCategory(row: Record<string, unknown>): Category {
  return {
    id: String(row.id),
    name: String(row.name),
    show_in_menu: Boolean(Number(row.show_in_menu)),
    show_in_inventory: Boolean(Number(row.show_in_inventory)),
    sort_order: Number(row.sort_order ?? 0),
    active: row.active === undefined || row.active === null ? true : Boolean(Number(row.active)),
    deleted_at: row.deleted_at ? String(row.deleted_at) : null,
    created_at: String(row.created_at ?? ''),
    updated_at: String(row.updated_at ?? ''),
    menu_product_count: Number(row.menu_product_count ?? 0),
    inventory_item_count: Number(row.inventory_item_count ?? 0),
  };
}

/** Genera un id/slug a partir del nombre, con el mismo estilo de las categorías existentes (ej. "tkelunch"). */
export function slugifyCategoryName(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

export async function listCategories(options: ListCategoriesOptions = {}): Promise<Category[]> {
  await ensureMigrations();

  const conditions: string[] = [];
  if (!options.includeDeleted) conditions.push('c.deleted_at IS NULL');
  if (!options.includeInactive) conditions.push('c.active = 1');
  if (options.scope === 'menu') conditions.push('c.show_in_menu = 1');
  if (options.scope === 'inventory') conditions.push('c.show_in_inventory = 1');

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const result = await db.execute(`${CATEGORY_SELECT} ${where} ORDER BY c.sort_order ASC, c.name ASC`);
  return result.rows.map((row) => mapCategory(row as Record<string, unknown>));
}

export async function getCategoryById(id: string): Promise<Category | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `${CATEGORY_SELECT} WHERE c.id = ? LIMIT 1`,
    args: [id],
  });
  if (result.rows.length === 0) return null;
  return mapCategory(result.rows[0] as Record<string, unknown>);
}

export async function getCategoryByName(name: string): Promise<Category | null> {
  await ensureMigrations();
  const result = await db.execute({
    sql: `${CATEGORY_SELECT} WHERE LOWER(c.name) = LOWER(?) AND c.deleted_at IS NULL LIMIT 1`,
    args: [name.trim()],
  });
  if (result.rows.length === 0) return null;
  return mapCategory(result.rows[0] as Record<string, unknown>);
}

/** Mapa id → nombre de todas las categorías (incluye eliminadas para no perder etiquetas históricas). */
export async function getCategoryLabelMap(): Promise<Map<string, string>> {
  const categories = await listCategories({ includeDeleted: true });
  return new Map(categories.map((c) => [c.id, c.name]));
}

async function generateUniqueCategoryId(name: string): Promise<string> {
  const base = slugifyCategoryName(name) || 'categoria';
  let candidate = base;
  let suffix = 2;

  while (await getCategoryById(candidate)) {
    candidate = `${base}${suffix}`;
    suffix++;
  }

  return candidate;
}

function validateName(name: string | undefined): string {
  const trimmed = name?.trim() ?? '';
  if (trimmed.length < 2) {
    throw new Error('El nombre debe tener al menos 2 caracteres');
  }
  if (trimmed.length > 60) {
    throw new Error('El nombre no puede superar los 60 caracteres');
  }
  return trimmed;
}

export async function createCategory(input: CategoryInput): Promise<Category> {
  await ensureMigrations();

  const name = validateName(input.name);
  const showInMenu = input.show_in_menu ?? true;
  const showInInventory = input.show_in_inventory ?? false;

  if (!showInMenu && !showInInventory) {
    throw new Error('La categoría debe estar disponible en el catálogo, en el inventario o en ambos');
  }

  const duplicated = await getCategoryByName(name);
  if (duplicated) {
    throw new Error('Ya existe una categoría con ese nombre');
  }

  let sortOrder = input.sort_order;
  if (sortOrder === undefined || !Number.isFinite(sortOrder)) {
    const maxResult = await db.execute('SELECT COALESCE(MAX(sort_order), 0) AS max_order FROM categories');
    sortOrder = Number(maxResult.rows[0]?.max_order ?? 0) + 1;
  }

  const id = await generateUniqueCategoryId(name);
  const active = input.active ?? true;

  await db.execute({
    sql: `INSERT INTO categories (id, name, show_in_menu, show_in_inventory, sort_order, active)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [id, name, showInMenu ? 1 : 0, showInInventory ? 1 : 0, Math.floor(sortOrder), active ? 1 : 0],
  });

  const created = await getCategoryById(id);
  if (!created) throw new Error('No se pudo crear la categoría');
  return created;
}

export async function updateCategory(id: string, input: CategoryUpdateInput): Promise<Category> {
  await ensureMigrations();

  const current = await getCategoryById(id);
  if (!current) throw new Error('Categoría no encontrada');

  const fields: string[] = [];
  const args: SqlArgs = [];

  if (input.name !== undefined) {
    const name = validateName(input.name);
    if (name.toLowerCase() !== current.name.toLowerCase()) {
      const duplicated = await getCategoryByName(name);
      if (duplicated && duplicated.id !== id) {
        throw new Error('Ya existe una categoría con ese nombre');
      }
    }
    fields.push('name = ?');
    args.push(name);
  }

  const nextShowInMenu = input.show_in_menu ?? current.show_in_menu;
  const nextShowInInventory = input.show_in_inventory ?? current.show_in_inventory;

  if (!nextShowInMenu && !nextShowInInventory) {
    throw new Error('La categoría debe estar disponible en el catálogo, en el inventario o en ambos');
  }

  if (input.show_in_menu !== undefined) {
    if (!input.show_in_menu && current.menu_product_count > 0) {
      throw new Error(
        `No puedes quitarla del catálogo: tiene ${current.menu_product_count} producto(s) vinculado(s). Reasígnalos primero.`,
      );
    }
    fields.push('show_in_menu = ?');
    args.push(input.show_in_menu ? 1 : 0);
  }

  if (input.show_in_inventory !== undefined) {
    if (!input.show_in_inventory && current.inventory_item_count > 0) {
      throw new Error(
        `No puedes quitarla del inventario: tiene ${current.inventory_item_count} insumo(s) vinculado(s). Reasígnalos primero.`,
      );
    }
    fields.push('show_in_inventory = ?');
    args.push(input.show_in_inventory ? 1 : 0);
  }

  if (input.sort_order !== undefined) {
    if (!Number.isFinite(input.sort_order)) throw new Error('Orden inválido');
    fields.push('sort_order = ?');
    args.push(Math.floor(input.sort_order));
  }

  if (input.active !== undefined) {
    fields.push('active = ?');
    args.push(input.active ? 1 : 0);
  }

  if (fields.length > 0) {
    fields.push('updated_at = CURRENT_TIMESTAMP');
    args.push(id);
    await db.execute({
      sql: `UPDATE categories SET ${fields.join(', ')} WHERE id = ?`,
      args,
    });
  }

  const updated = await getCategoryById(id);
  if (!updated) throw new Error('Categoría no encontrada');
  return updated;
}

/** Borrado lógico: la categoría deja de aparecer en selectores, pero conserva su historial. */
export async function softDeleteCategory(id: string): Promise<Category> {
  await ensureMigrations();

  const current = await getCategoryById(id);
  if (!current) throw new Error('Categoría no encontrada');
  if (current.deleted_at) return current;

  const linked = current.menu_product_count + current.inventory_item_count;
  if (linked > 0) {
    throw new Error(
      `No se puede eliminar: tiene ${current.menu_product_count} producto(s) y ${current.inventory_item_count} insumo(s) vinculados. Reasígnalos a otra categoría primero.`,
    );
  }

  await db.execute({
    sql: 'UPDATE categories SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    args: [id],
  });

  const deleted = await getCategoryById(id);
  if (!deleted) throw new Error('Categoría no encontrada');
  return deleted;
}

export async function restoreCategory(id: string): Promise<Category> {
  await ensureMigrations();

  const current = await getCategoryById(id);
  if (!current) throw new Error('Categoría no encontrada');
  if (!current.deleted_at) return current;

  const duplicated = await getCategoryByName(current.name);
  if (duplicated && duplicated.id !== id) {
    throw new Error('Ya existe una categoría activa con ese nombre. Renómbrala antes de restaurar.');
  }

  await db.execute({
    sql: 'UPDATE categories SET deleted_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
    args: [id],
  });

  const restored = await getCategoryById(id);
  if (!restored) throw new Error('Categoría no encontrada');
  return restored;
}

/** Categoría activa (no eliminada y visible) disponible para productos del catálogo / menú. */
export async function isValidMenuCategory(id: string): Promise<boolean> {
  if (!id) return false;
  const category = await getCategoryById(id);
  return Boolean(category && !category.deleted_at && category.active && category.show_in_menu);
}

/** Categoría activa (no eliminada y visible) disponible para insumos del inventario. */
export async function isValidInventoryCategory(id: string): Promise<boolean> {
  if (!id) return false;
  const category = await getCategoryById(id);
  return Boolean(category && !category.deleted_at && category.active && category.show_in_inventory);
}

/** Existe en la tabla (aunque esté eliminada). Útil para no romper ediciones de registros antiguos. */
export async function categoryExists(id: string): Promise<boolean> {
  if (!id) return false;
  return Boolean(await getCategoryById(id));
}
