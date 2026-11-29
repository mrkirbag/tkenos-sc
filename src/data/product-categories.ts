export type ProductCategory = {
  id: string;
  label: string;
};

export type MenuCategory = ProductCategory;
export type InventoryCategory = ProductCategory;

export type InventoryUnit = {
  id: string;
  label: string;
};

/**
 * Categorías por defecto. Solo se usan para sembrar la tabla `categories` la primera vez
 * y como respaldo de etiquetas. Las categorías reales se administran en Panel → Categorías.
 */
export const productCategories: ProductCategory[] = [
  { id: 'tkelunch', label: 'Tke Lunch' },
  { id: 'pastelitos', label: 'Pastelitos' },
  { id: 'tkelunchcombinados', label: 'Tke Lunch Combinados' },
  { id: 'supertke', label: 'Super Tke' },
  { id: 'combosmixtos', label: 'Combos Mixtos' },
  { id: 'tkenospasapaleros', label: 'T-keños Pasapaleros' },
  { id: 'pastelitospasapaleros', label: 'Pastelitos Pasapaleros' },
  { id: 'pasapalosmixtos', label: 'Pasapalos Mixtos' },
  { id: 'congelados', label: 'Congelados' },
  { id: 'bebidas', label: 'Bebidas' },
  { id: 'toppings', label: 'Toppings' },
];

/** Categorías del menú para comandas y catálogo. */
export const menuCategories: MenuCategory[] = productCategories;

/** Categorías de insumos controlados en inventario. */
export const inventoryCategories: InventoryCategory[] = [
  { id: 'combos', label: 'Combos' },
  { id: 'tequenos', label: 'Tequeños' },
  { id: 'pastelitos', label: 'Pastelitos' },
  { id: 'tkelunch', label: 'Tke Lunch' },
  { id: 'supertke', label: 'Super Tke' },
  { id: 'tkenospasapaleros', label: 'Tkeños Pasapaleros' },
  { id: 'pastelitospasapaleros', label: 'Pastelitos Pasapaleros' },
  { id: 'pasapalosmixtos', label: 'Pasapalos Mixtos' },
  { id: 'congelados', label: 'Congelados' },
  { id: 'toppings', label: 'Toppings' },
  { id: 'bebidas', label: 'Bebidas' },
  { id: 'paqueteria', label: 'Paquetería' },
];

export const inventoryUnits: InventoryUnit[] = [
  { id: 'unidades', label: 'Unidades' }
];

const LEGACY_MENU_CATEGORY_LABELS: Record<string, string> = {
  combos: 'Combos',
  tequenos: 'Tequeños',
  congelados: 'Congelados',
  toppings: 'Toppings',
  salsas: 'Salsas',
  adicionales: 'Adicionales',
};

const LEGACY_INVENTORY_CATEGORY_LABELS: Record<string, string> = {
  combos: 'Combos',
  tequenos: 'Tequeños',
  congelados: 'Congelados',
  panaderia: 'Panadería',
  insumos: 'Insumos',
  empaques: 'Empaques',
  adicionales: 'Adicionales',
  salsas: 'Salsas',
  toppings: 'Toppings',
  paqueteria: 'Paquetería',
};

export function getMenuCategoryLabel(id: string, categories?: ProductCategory[]): string {
  return (
    categories?.find((c) => c.id === id)?.label ??
    menuCategories.find((c) => c.id === id)?.label ??
    LEGACY_MENU_CATEGORY_LABELS[id] ??
    id
  );
}

export function getInventoryCategoryLabel(id: string, categories?: ProductCategory[]): string {
  return (
    categories?.find((c) => c.id === id)?.label ??
    inventoryCategories.find((c) => c.id === id)?.label ??
    LEGACY_INVENTORY_CATEGORY_LABELS[id] ??
    id
  );
}

/** Etiqueta por defecto para una categoría (usada al sembrar/vincular la tabla `categories`). */
export function getLegacyCategoryLabel(id: string): string {
  return (
    menuCategories.find((c) => c.id === id)?.label ??
    inventoryCategories.find((c) => c.id === id)?.label ??
    LEGACY_MENU_CATEGORY_LABELS[id] ??
    LEGACY_INVENTORY_CATEGORY_LABELS[id] ??
    id
  );
}

export function getInventoryUnitLabel(id: string): string {
  return inventoryUnits.find((u) => u.id === id)?.label ?? id;
}

export function isValidMenuCategory(id: string): boolean {
  return (
    menuCategories.some((c) => c.id === id) ||
    id === 'adicionales' ||
    id === 'toppings' ||
    id === 'salsas'
  );
}

export function isValidInventoryCategory(id: string): boolean {
  return (
    inventoryCategories.some((c) => c.id === id) ||
    id in LEGACY_INVENTORY_CATEGORY_LABELS
  );
}

export function isValidInventoryUnit(id: string): boolean {
  return inventoryUnits.some((u) => u.id === id);
}
