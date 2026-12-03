import type { APIRoute } from 'astro';

import { requireAdmin } from '@/lib/auth/require-admin';
import { createCategory, listCategories, type CategoryScope } from '@/lib/db/categories';

export const GET: APIRoute = async (context) => {
  const session = context.locals.session;
  if (!session) {
    return Response.json({ error: 'No autenticado' }, { status: 401 });
  }

  const scopeParam = context.url.searchParams.get('scope');
  const scope: CategoryScope | undefined =
    scopeParam === 'menu' || scopeParam === 'inventory' ? scopeParam : undefined;

  // Las categorías eliminadas son solo para admin; las inactivas (ocultas al público) pueden verse en el panel
  const includeDeleted =
    session.role === 'admin' && context.url.searchParams.get('includeDeleted') === '1';
  const includeInactive = context.url.searchParams.get('includeInactive') === '1';

  const categories = await listCategories({ includeDeleted, includeInactive, scope });
  return Response.json({ categories });
};

export const POST: APIRoute = async (context) => {
  const auth = requireAdmin(context);
  if (auth instanceof Response) return auth;

  let body: {
    name?: string;
    show_in_menu?: boolean;
    show_in_inventory?: boolean;
    sort_order?: number;
    active?: boolean;
  };

  try {
    body = await context.request.json();
  } catch {
    return Response.json({ error: 'Datos inválidos' }, { status: 400 });
  }

  try {
    const category = await createCategory({
      name: body.name ?? '',
      show_in_menu: body.show_in_menu !== undefined ? Boolean(body.show_in_menu) : undefined,
      show_in_inventory:
        body.show_in_inventory !== undefined ? Boolean(body.show_in_inventory) : undefined,
      sort_order: body.sort_order !== undefined ? Number(body.sort_order) : undefined,
      active: body.active !== undefined ? Boolean(body.active) : undefined,
    });
    return Response.json({ category }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'No se pudo crear la categoría';
    const status = message.includes('Ya existe') ? 409 : 400;
    return Response.json({ error: message }, { status });
  }
};
