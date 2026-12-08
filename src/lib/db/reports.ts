import { getInventoryCategoryLabel, getInventoryUnitLabel } from '@/data/product-categories';
import {
  resolveInventoryDeduction,
  resolveMenuInventoryDeductions,
  type MenuInventoryLink,
} from '@/lib/inventory/menu-inventory';
import { parseOrderItemExtras } from '@/lib/orders/item-extras';
import { parseOrderItemFlavors } from '@/lib/orders/item-flavors';

import { db } from './client';
import { parseInventoryItems } from './products';
import type { SqlArgs } from './sql';
import type { ForeignCurrency, OrderType, PaymentMethod } from './types';

export type SalesReportFilters = {
  dateFrom?: string;
  dateTo?: string;
};

export type SalesReportSummary = {
  total_sales: number;
  order_count: number;
  average_ticket: number;
  mesa_sales: number;
  delivery_sales: number;
  mesa_count: number;
  delivery_count: number;
};

export type SalesByDay = {
  date: string;
  total: number;
  count: number;
};

export type TopProduct = {
  product_name: string;
  quantity: number;
  total: number;
};

export type PaymentMethodReport = {
  payment_method: PaymentMethod;
  foreign_currency: ForeignCurrency | null;
  total_cop: number;
  count: number;
};

export type OrderTypeReport = {
  order_type: OrderType;
  total: number;
  count: number;
};

export type SalesReport = {
  summary: SalesReportSummary;
  sales_by_day: SalesByDay[];
  top_products: TopProduct[];
  payment_methods: PaymentMethodReport[];
  order_types: OrderTypeReport[];
};

export type InventorySoldItem = {
  product_id: string;
  name: string;
  category: string;
  category_name: string;
  unit: string;
  current_stock: number;
  units_sold: number;
  order_count: number;
};

export type InventorySalesReportSummary = {
  total_units_sold: number;
  distinct_items: number;
  order_count: number;
};

export type InventorySalesReport = {
  summary: InventorySalesReportSummary;
  items: InventorySoldItem[];
};

function buildPaidOrderFilter(filters: SalesReportFilters): {
  conditions: string[];
  args: SqlArgs;
} {
  const conditions = ['o.cash_register_id IS NOT NULL'];
  const args: SqlArgs = [];

  if (filters.dateFrom) {
    conditions.push('o.updated_at >= ?');
    args.push(filters.dateFrom);
  }

  if (filters.dateTo) {
    conditions.push('o.updated_at <= ?');
    args.push(`${filters.dateTo}T23:59:59.999Z`);
  }

  return { conditions, args };
}

export async function getSalesReport(filters: SalesReportFilters = {}): Promise<SalesReport> {
  const { conditions, args } = buildPaidOrderFilter(filters);
  const whereClause = conditions.join(' AND ');

  const [summaryResult, salesByDayResult, topProductsResult, paymentMethodsResult, orderTypesResult] =
    await Promise.all([
      db.execute({
        sql: `
          SELECT
            COALESCE(SUM(o.total), 0) AS total_sales,
            COUNT(*) AS order_count,
            COALESCE(SUM(CASE WHEN o.order_type = 'mesa' THEN o.total ELSE 0 END), 0) AS mesa_sales,
            COALESCE(SUM(CASE WHEN o.order_type = 'delivery' THEN o.total ELSE 0 END), 0) AS delivery_sales,
            COALESCE(SUM(CASE WHEN o.order_type = 'mesa' THEN 1 ELSE 0 END), 0) AS mesa_count,
            COALESCE(SUM(CASE WHEN o.order_type = 'delivery' THEN 1 ELSE 0 END), 0) AS delivery_count
          FROM orders o
          WHERE ${whereClause}
        `,
        args,
      }),
      db.execute({
        sql: `
          SELECT
            strftime('%Y-%m-%d', o.updated_at) AS date,
            COALESCE(SUM(o.total), 0) AS total,
            COUNT(*) AS count
          FROM orders o
          WHERE ${whereClause}
          GROUP BY strftime('%Y-%m-%d', o.updated_at)
          ORDER BY date ASC
        `,
        args,
      }),
      db.execute({
        sql: `
          SELECT
            p.name AS product_name,
            COALESCE(SUM(oi.quantity), 0) AS quantity,
            COALESCE(SUM(oi.quantity * oi.price_at_sale), 0) AS total
          FROM order_items oi
          INNER JOIN orders o ON o.id = oi.order_id
          INNER JOIN products p ON p.id = oi.product_id
          WHERE ${whereClause}
          GROUP BY p.id, p.name
          ORDER BY total DESC
          LIMIT 10
        `,
        args,
      }),
      db.execute({
        sql: `
          SELECT
            op.payment_method,
            op.foreign_currency,
            COALESCE(SUM(op.amount_cop), 0) AS total_cop,
            COUNT(*) AS count
          FROM order_payments op
          INNER JOIN orders o ON o.id = op.order_id
          WHERE ${whereClause}
          GROUP BY op.payment_method, op.foreign_currency
          ORDER BY total_cop DESC
        `,
        args,
      }),
      db.execute({
        sql: `
          SELECT
            o.order_type,
            COALESCE(SUM(o.total), 0) AS total,
            COUNT(*) AS count
          FROM orders o
          WHERE ${whereClause}
          GROUP BY o.order_type
          ORDER BY total DESC
        `,
        args,
      }),
    ]);

  const summaryRow = summaryResult.rows[0] as Record<string, unknown>;
  const totalSales = Number(summaryRow.total_sales);
  const orderCount = Number(summaryRow.order_count);

  return {
    summary: {
      total_sales: totalSales,
      order_count: orderCount,
      average_ticket: orderCount > 0 ? totalSales / orderCount : 0,
      mesa_sales: Number(summaryRow.mesa_sales),
      delivery_sales: Number(summaryRow.delivery_sales),
      mesa_count: Number(summaryRow.mesa_count),
      delivery_count: Number(summaryRow.delivery_count),
    },
    sales_by_day: salesByDayResult.rows.map((row) => {
      const record = row as Record<string, unknown>;
      return {
        date: String(record.date),
        total: Number(record.total),
        count: Number(record.count),
      };
    }),
    top_products: topProductsResult.rows.map((row) => {
      const record = row as Record<string, unknown>;
      return {
        product_name: String(record.product_name),
        quantity: Number(record.quantity),
        total: Number(record.total),
      };
    }),
    payment_methods: paymentMethodsResult.rows.map((row) => {
      const record = row as Record<string, unknown>;
      return {
        payment_method: record.payment_method as PaymentMethod,
        foreign_currency: record.foreign_currency
          ? (String(record.foreign_currency) as ForeignCurrency)
          : null,
        total_cop: Number(record.total_cop),
        count: Number(record.count),
      };
    }),
    order_types: orderTypesResult.rows.map((row) => {
      const record = row as Record<string, unknown>;
      return {
        order_type: record.order_type as OrderType,
        total: Number(record.total),
        count: Number(record.count),
      };
    }),
  };
}

export async function getInventorySalesReport(
  filters: SalesReportFilters = {},
): Promise<InventorySalesReport> {
  const { conditions, args } = buildPaidOrderFilter(filters);
  const whereClause = conditions.join(' AND ');

  const [orderItemsResult, inventoryMetaResult, allProductLinksResult] = await Promise.all([
    db.execute({
      sql: `
        SELECT
          oi.order_id,
          oi.product_id,
          oi.quantity,
          oi.extras,
          oi.flavors,
          p.requires_inventory,
          p.inventory_product_id,
          p.inventory_units_per_sale,
          p.inventory_items
        FROM order_items oi
        INNER JOIN orders o ON o.id = oi.order_id
        INNER JOIN products p ON p.id = oi.product_id
        WHERE ${whereClause}
      `,
      args,
    }),
    db.execute(`
      SELECT
        p.id,
        p.name,
        p.category,
        c.name AS db_category_name,
        i.unit,
        i.stock
      FROM products p
      INNER JOIN inventory i ON i.product_id = p.id
      LEFT JOIN categories c ON c.id = p.category
      WHERE p.requires_inventory = 1
    `),
    db.execute(`
      SELECT
        id,
        requires_inventory,
        inventory_product_id,
        inventory_units_per_sale,
        inventory_items
      FROM products
    `),
  ]);

  const inventoryMeta = new Map<
    string,
    {
      name: string;
      category: string;
      category_name: string;
      unit: string;
      current_stock: number;
    }
  >();

  for (const row of inventoryMetaResult.rows) {
    const r = row as Record<string, unknown>;
    const catId = String(r.category ?? '');
    const unitId = String(r.unit ?? 'unidades');
    inventoryMeta.set(String(r.id), {
      name: String(r.name),
      category: catId,
      category_name: r.db_category_name ? String(r.db_category_name) : getInventoryCategoryLabel(catId),
      unit: getInventoryUnitLabel(unitId),
      current_stock: Number(r.stock ?? 0),
    });
  }

  const productLinks = new Map<string, MenuInventoryLink>();
  for (const row of allProductLinksResult.rows) {
    const r = row as Record<string, unknown>;
    productLinks.set(String(r.id), {
      requires_inventory: Boolean(r.requires_inventory),
      inventory_product_id: r.inventory_product_id ? String(r.inventory_product_id) : null,
      inventory_units_per_sale: Number(r.inventory_units_per_sale ?? 1),
      inventory_items: parseInventoryItems(r.inventory_items),
    });
  }

  const totalsByInventoryId = new Map<
    string,
    { units: number; orderIds: Set<string> }
  >();
  const distinctPaidOrderIds = new Set<string>();

  function addUsage(inventoryProductId: string, units: number, orderId: string) {
    if (!inventoryProductId || units <= 0) return;
    let entry = totalsByInventoryId.get(inventoryProductId);
    if (!entry) {
      entry = { units: 0, orderIds: new Set() };
      totalsByInventoryId.set(inventoryProductId, entry);
    }
    entry.units += units;
    entry.orderIds.add(orderId);
  }

  for (const row of orderItemsResult.rows) {
    const r = row as Record<string, unknown>;
    const orderId = String(r.order_id);
    const productId = String(r.product_id);
    const quantity = Math.max(0, Number(r.quantity ?? 0));
    if (quantity <= 0) continue;

    distinctPaidOrderIds.add(orderId);

    // 1. Insumos fijos del producto (receta / inventario directo / combo fijo)
    const mainLink: MenuInventoryLink = {
      requires_inventory: Boolean(r.requires_inventory),
      inventory_product_id: r.inventory_product_id ? String(r.inventory_product_id) : null,
      inventory_units_per_sale: Number(r.inventory_units_per_sale ?? 1),
      inventory_items: parseInventoryItems(r.inventory_items),
    };
    const fixedDeductions = resolveMenuInventoryDeductions(productId, mainLink, quantity);
    for (const d of fixedDeductions) {
      addUsage(d.productId, d.quantity, orderId);
    }

    // 2. Sabores del combo con insumo vinculado
    const flavors = parseOrderItemFlavors(r.flavors);
    for (const flavor of flavors) {
      if (flavor.inventoryProductId) {
        addUsage(flavor.inventoryProductId, (flavor.units ?? 1) * quantity, orderId);
      }
    }

    // 3. Adicionales / extras con insumo vinculado
    const extras = parseOrderItemExtras(r.extras);
    for (const extra of extras) {
      const extraLink = productLinks.get(extra.product_id);
      if (!extraLink) continue;
      const extraDeduction = resolveInventoryDeduction(extra.product_id, extraLink, quantity);
      if (extraDeduction) {
        addUsage(extraDeduction.productId, extraDeduction.quantity, orderId);
      }
    }
  }

  const items: InventorySoldItem[] = Array.from(totalsByInventoryId.entries())
    .map(([productId, data]) => {
      const meta = inventoryMeta.get(productId);
      return {
        product_id: productId,
        name: meta?.name ?? 'Insumo',
        category: meta?.category ?? '',
        category_name: meta?.category_name ?? 'Sin categoría',
        unit: meta?.unit ?? 'Unidades',
        current_stock: meta?.current_stock ?? 0,
        units_sold: data.units,
        order_count: data.orderIds.size,
      };
    })
    .sort((a, b) => b.units_sold - a.units_sold || a.name.localeCompare(b.name));

  const totalUnitsSold = items.reduce((sum, item) => sum + item.units_sold, 0);

  return {
    summary: {
      total_units_sold: totalUnitsSold,
      distinct_items: items.length,
      order_count: distinctPaidOrderIds.size,
    },
    items,
  };
}
