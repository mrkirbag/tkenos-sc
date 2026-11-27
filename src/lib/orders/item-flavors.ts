import type { OrderItemFlavor, ProductFlavorGroup } from '@/lib/db/types';

export function isValidOrderItemFlavor(value: unknown): value is OrderItemFlavor {
  if (!value || typeof value !== 'object') return false;

  const f = value as Record<string, unknown>;
  return (
    typeof f.groupId === 'string' &&
    typeof f.groupName === 'string' &&
    typeof f.optionId === 'string' &&
    typeof f.optionName === 'string' &&
    typeof f.units === 'number' &&
    Number.isFinite(f.units)
  );
}

export function parseOrderItemFlavors(value: unknown): OrderItemFlavor[] {
  if (!value) return [];

  let parsed: unknown = value;
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }

  if (!Array.isArray(parsed)) return [];
  return parsed.filter(isValidOrderItemFlavor);
}

export function resolveFixedComboFlavors(
  flavorGroups?: ProductFlavorGroup[] | null,
): OrderItemFlavor[] {
  if (!flavorGroups || flavorGroups.length === 0) return [];

  const resolved: OrderItemFlavor[] = [];
  for (const group of flavorGroups) {
    const units = Math.max(1, Number(group.units) || 1);
    const firstOption = group.options?.[0];
    const flavorName = (firstOption?.name || group.name || '').trim();
    if (!flavorName) continue;

    resolved.push({
      groupId: group.id,
      groupName: flavorName,
      optionId: firstOption?.id || group.id,
      optionName: flavorName,
      inventoryProductId: firstOption?.inventory_product_id ?? null,
      units,
    });
  }

  return resolved;
}

export function formatFlavorLine(flavor: OrderItemFlavor): string {
  const units = Math.max(1, Number(flavor.units) || 1);
  if (flavor.groupName.trim().toLowerCase() === flavor.optionName.trim().toLowerCase()) {
    return `${flavor.optionName} (${units} ${units === 1 ? 'ud' : 'uds'})`;
  }
  return `${flavor.groupName}: ${flavor.optionName}`;
}

export function formatFlavorsSummary(flavors: OrderItemFlavor[]): string {
  if (!flavors || flavors.length === 0) return '';
  return flavors.map(formatFlavorLine).join(' | ');
}
