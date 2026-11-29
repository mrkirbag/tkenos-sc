import { useQuery } from '@tanstack/react-query';

import { fetchJson } from '@/lib/api/parseError';
import type { Category, CategoryScope } from '@/lib/db/categories';
import { queryKeys } from '@/lib/query/keys';

export type UseCategoriesOptions = {
  scope?: CategoryScope;
  includeDeleted?: boolean;
  includeInactive?: boolean;
};

async function fetchCategories(options: UseCategoriesOptions = {}): Promise<Category[]> {
  const params = new URLSearchParams();
  if (options.scope) params.set('scope', options.scope);
  if (options.includeDeleted) params.set('includeDeleted', '1');
  if (options.includeInactive) params.set('includeInactive', '1');
  const qs = params.toString();
  const data = await fetchJson<{ categories: Category[] }>(
    `/api/categories${qs ? `?${qs}` : ''}`,
  );
  return data.categories ?? [];
}

export function useCategories(options: UseCategoriesOptions = {}) {
  const query = useQuery({
    queryKey: queryKeys.categories({
      scope: options.scope,
      includeDeleted: options.includeDeleted,
      includeInactive: options.includeInactive,
    }),
    queryFn: () => fetchCategories(options),
  });

  return {
    categories: query.data ?? [],
    isLoading: query.isLoading,
    isFetching: query.isFetching,
    error: query.error,
    refetch: query.refetch,
  };
}
