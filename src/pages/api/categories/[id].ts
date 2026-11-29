import type { APIRoute } from 'astro';

import { requireAdmin } from '@/lib/auth/require-admin';
import {
  getCategoryById,
  restoreCategory,
  softDeleteCategory,
  updateCategory,
} from '@/lib/db/categories';

function errorResponse(error: unknown, fallback: string): Response {
  const message = error instanceof Error ? error.message : fallback;
  let status = 400;
  if (message.includes('no encontrada')) status = 404;
  else if (message.includes('Ya existe') || message.includes('vinculad')) status = 409;
  return Response.json({ error: message }, { status });
}

export const GET: APIRoute = async (context) => {
  const auth = requireAdmin(context);
  if (auth instanceof Response) return auth;

  const { id } = context.params;
  if (!id) return Response.json({ error: 'ID requerido' }, { status: 400 });

  const category = await getCategoryById(id);
  if (!category) return Response.json({ error: 'Categoría no encontrada' }, { status: 404 });

  return Response.json({ category });
};

export const PATCH: APIRoute = async (context) => {
  const auth = requireAdmin(context);
  if (auth instanceof Response) return auth;

  const { id } = context.params;
  if (!id) return Response.json({ error: 'ID requerido' }, { status: 400 });

  let body: {
    name?: string;
    show_in_menu?: boolean;
    show_in_inventory?: boolean;
    sort_order?: number;
    active?: boolean;
    restore?: boolean;
  };

  try {
    body = await context.request.json();
  } catch {
    return Response.json({ error: 'Datos inválidos' }, { status: 400 });
  }

  try {
    if (body.restore) {
      await restoreCategory(id);
    }

    const category = await updateCategory(id, {
      name: body.name,
      show_in_menu: body.show_in_menu !== undefined ? Boolean(body.show_in_menu) : undefined,
      show_in_inventory:
        body.show_in_inventory !== undefined ? Boolean(body.show_in_inventory) : undefined,
      sort_order: body.sort_order !== undefined ? Number(body.sort_order) : undefined,
      active: body.active !== undefined ? Boolean(body.active) : undefined,
    });

    return Response.json({ category });
  } catch (error) {
    return errorResponse(error, 'No se pudo actualizar la categoría');
  }
};

/** Borrado lógico */
export const DELETE: APIRoute = async (context) => {
  const auth = requireAdmin(context);
  if (auth instanceof Response) return auth;

  const { id } = context.params;
  if (!id) return Response.json({ error: 'ID requerido' }, { status: 400 });

  try {
    const category = await softDeleteCategory(id);
    return Response.json({ category });
  } catch (error) {
    return errorResponse(error, 'No se pudo eliminar la categoría');
  }
};
