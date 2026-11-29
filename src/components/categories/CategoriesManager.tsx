import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Eye, EyeOff, Loader2, Pencil, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';

import { useToast } from '@/components/providers/ToastProvider';
import { Alert, EmptyState, SkeletonTable } from '@/components/ui/Feedback';
import Modal from '@/components/ui/Modal';
import { parseError } from '@/lib/api/parseError';
import type { Category } from '@/lib/db/categories';
import { useCategories } from '@/lib/hooks/queries/useCategories';
import { withAppProviders } from '@/lib/providers/withAppProviders';

import './CategoriesManager.css';

type FormMode = 'create' | 'edit';
type ScopeFilter = 'all' | 'menu' | 'inventory';

type CategoryFormState = {
  name: string;
  show_in_menu: boolean;
  show_in_inventory: boolean;
  sort_order: string;
  active: boolean;
};

const emptyForm: CategoryFormState = {
  name: '',
  show_in_menu: true,
  show_in_inventory: false,
  sort_order: '0',
  active: true,
};

function CategoriesManager() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [showDeleted, setShowDeleted] = useState(false);
  const { categories, isLoading, error: loadError } = useCategories({
    includeDeleted: true,
    includeInactive: true,
  });

  const [formError, setFormError] = useState('');
  const [formMode, setFormMode] = useState<FormMode | null>(null);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [form, setForm] = useState<CategoryFormState>(emptyForm);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [scopeFilter, setScopeFilter] = useState<ScopeFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const filteredCategories = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return categories.filter((cat) => {
      if (!showDeleted && cat.deleted_at) return false;
      if (scopeFilter === 'menu' && !cat.show_in_menu) return false;
      if (scopeFilter === 'inventory' && !cat.show_in_inventory) return false;
      if (!query) return true;

      return (
        cat.name.toLowerCase().includes(query) ||
        cat.id.toLowerCase().includes(query)
      );
    });
  }, [categories, showDeleted, scopeFilter, searchQuery]);

  const activeCount = useMemo(
    () => categories.filter((c) => !c.deleted_at).length,
    [categories],
  );
  const deletedCount = categories.length - activeCount;

  const invalidateAll = () => {
    void queryClient.invalidateQueries({ queryKey: ['categories'] });
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    void queryClient.invalidateQueries({ queryKey: ['inventory'] });
    void queryClient.invalidateQueries({ queryKey: ['menu-products'] });
  };

  const saveMutation = useMutation({
    mutationFn: async (payload: {
      mode: FormMode;
      categoryId?: string;
      body: Record<string, unknown>;
    }) => {
      const url =
        payload.mode === 'edit' && payload.categoryId
          ? `/api/categories/${payload.categoryId}`
          : '/api/categories';
      const method = payload.mode === 'edit' ? 'PATCH' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload.body),
      });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onSuccess: (_, variables) => {
      invalidateAll();
      toast.success(
        variables.mode === 'create' ? 'Categoría creada' : 'Categoría actualizada',
      );
      closeForm();
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : 'No se pudo guardar la categoría'),
  });

  const deleteMutation = useMutation({
    mutationFn: async (categoryId: string) => {
      const response = await fetch(`/api/categories/${categoryId}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onSuccess: () => {
      invalidateAll();
      setConfirmDeleteId(null);
      setFormError('');
      toast.success('Categoría eliminada');
    },
    onError: (err) => {
      setConfirmDeleteId(null);
      setFormError(err instanceof Error ? err.message : 'No se pudo eliminar la categoría');
    },
  });

  const restoreMutation = useMutation({
    mutationFn: async (categoryId: string) => {
      const response = await fetch(`/api/categories/${categoryId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true }),
      });
      if (!response.ok) throw new Error(await parseError(response));
    },
    onSuccess: () => {
      invalidateAll();
      setFormError('');
      toast.success('Categoría restaurada');
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : 'No se pudo restaurar la categoría'),
  });

  const toggleActiveMutation = useMutation({
    mutationFn: async (category: Category) => {
      const response = await fetch(`/api/categories/${category.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !category.active }),
      });
      if (!response.ok) throw new Error(await parseError(response));
      return !category.active;
    },
    onSuccess: (nextActive) => {
      invalidateAll();
      setFormError('');
      toast.success(nextActive ? 'Categoría activada' : 'Categoría desactivada');
    },
    onError: (err) =>
      setFormError(err instanceof Error ? err.message : 'No se pudo cambiar el estado'),
  });

  function clearFilters() {
    setScopeFilter('all');
    setSearchQuery('');
    setShowDeleted(false);
  }

  function openCreateForm() {
    const nextOrder =
      categories.reduce((max, c) => Math.max(max, c.sort_order), 0) + 1;
    setFormMode('create');
    setEditingCategory(null);
    setForm({
      name: '',
      show_in_menu: true,
      show_in_inventory: false,
      sort_order: String(nextOrder),
      active: true,
    });
    setFormError('');
  }

  function openEditForm(category: Category) {
    setFormMode('edit');
    setEditingCategory(category);
    setForm({
      name: category.name,
      show_in_menu: category.show_in_menu,
      show_in_inventory: category.show_in_inventory,
      sort_order: String(category.sort_order),
      active: category.active,
    });
    setFormError('');
  }

  function closeForm() {
    setFormMode(null);
    setEditingCategory(null);
    setForm(emptyForm);
    setFormError('');
  }

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError('');

    if (!form.show_in_menu && !form.show_in_inventory) {
      setFormError('Debes seleccionar al menos Catálogo o Inventario');
      return;
    }

    const body = {
      name: form.name.trim(),
      show_in_menu: form.show_in_menu,
      show_in_inventory: form.show_in_inventory,
      sort_order: Number(form.sort_order) || 0,
      active: form.active,
    };

    if (formMode === 'create') {
      saveMutation.mutate({ mode: 'create', body });
      return;
    }

    if (formMode === 'edit' && editingCategory) {
      saveMutation.mutate({
        mode: 'edit',
        categoryId: editingCategory.id,
        body,
      });
    }
  }

  const displayError =
    formError ||
    (loadError instanceof Error ? loadError.message : loadError ? 'No se pudo cargar la lista' : '');

  return (
    <div className="categories-manager">
      <div className="categories-manager__toolbar">
        <div className="categories-manager__toolbar-left">
          <div className="categories-manager__summary" aria-live="polite">
            <span className="categories-manager__summary-value">{filteredCategories.length}</span>
            <div className="categories-manager__summary-copy">
              <span className="categories-manager__summary-label">
                {filteredCategories.length === 1 ? 'categoría' : 'categorías'}
              </span>
              {filteredCategories.length !== activeCount && (
                <span className="categories-manager__summary-total">
                  de {activeCount} activas
                </span>
              )}
            </div>
          </div>

          <label className="categories-manager__search">
            <Search size={16} aria-hidden />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar categorías..."
              aria-label="Buscar categorías"
            />
            {searchQuery && (
              <button
                type="button"
                className="categories-manager__search-clear"
                onClick={() => setSearchQuery('')}
                aria-label="Limpiar búsqueda"
              >
                <X size={16} />
              </button>
            )}
          </label>

          <label className="categories-manager__filter">
            <select
              value={scopeFilter}
              onChange={(e) => setScopeFilter(e.target.value as ScopeFilter)}
              aria-label="Filtrar por módulo"
            >
              <option value="all">Todos los módulos</option>
              <option value="menu">Solo Catálogo</option>
              <option value="inventory">Solo Inventario</option>
            </select>
          </label>

          {deletedCount > 0 && (
            <label className="categories-manager__deleted-toggle">
              <input
                type="checkbox"
                checked={showDeleted}
                onChange={(e) => setShowDeleted(e.target.checked)}
              />
              <span>Ver eliminadas ({deletedCount})</span>
            </label>
          )}
        </div>

        <button type="button" className="categories-manager__create" onClick={openCreateForm}>
          <Plus size={18} />
          Nueva categoría
        </button>
      </div>

      {displayError && !formMode && <Alert>{displayError}</Alert>}

      {isLoading ? (
        <SkeletonTable rows={8} />
      ) : filteredCategories.length === 0 ? (
        <EmptyState
          title="No se encontraron categorías."
          actions={
            categories.length > 0 ? (
              <button type="button" className="categories-manager__cancel" onClick={clearFilters}>
                Limpiar filtros
              </button>
            ) : (
              <button type="button" className="categories-manager__create" onClick={openCreateForm}>
                <Plus size={18} />
                Crear la primera
              </button>
            )
          }
        />
      ) : (
        <div className="categories-manager__table-wrap">
          <table className="categories-manager__table">
            <thead>
              <tr>
                <th>Nombre</th>
                <th>Módulos</th>
                <th>Orden</th>
                <th>Vinculados</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {filteredCategories.map((category) => {
                const isDeleted = Boolean(category.deleted_at);
                const totalLinked =
                  category.menu_product_count + category.inventory_item_count;

                return (
                  <tr
                    key={category.id}
                    className={
                      isDeleted
                        ? 'categories-manager__row--deleted'
                        : !category.active
                          ? 'categories-manager__row--inactive'
                          : undefined
                    }
                  >
                    <td data-label="Nombre">
                      <div className="categories-manager__name-cell">
                        <span className="categories-manager__name">{category.name}</span>
                        <span className="categories-manager__slug">{category.id}</span>
                        {isDeleted ? (
                          <span className="categories-manager__deleted-badge">Eliminada</span>
                        ) : !category.active ? (
                          <span className="categories-manager__inactive-badge">Oculta</span>
                        ) : null}
                      </div>
                    </td>
                    <td data-label="Módulos">
                      <div className="categories-manager__scopes">
                        {category.show_in_menu && (
                          <span className="categories-manager__scope categories-manager__scope--menu">
                            Catálogo
                          </span>
                        )}
                        {category.show_in_inventory && (
                          <span className="categories-manager__scope categories-manager__scope--inventory">
                            Inventario
                          </span>
                        )}
                      </div>
                    </td>
                    <td data-label="Orden">
                      <span className="categories-manager__order">{category.sort_order}</span>
                    </td>
                    <td data-label="Vinculados">
                      <span className="categories-manager__linked">
                        {category.menu_product_count} prod. · {category.inventory_item_count} ins.
                      </span>
                    </td>
                    <td data-label="Acciones">
                      <div className="categories-manager__actions">
                        {!isDeleted && (
                          <button
                            type="button"
                            className={`categories-manager__action${
                              !category.active ? ' categories-manager__action--restore' : ''
                            }`}
                            onClick={() => toggleActiveMutation.mutate(category)}
                            disabled={toggleActiveMutation.isPending}
                            aria-label={
                              category.active
                                ? `Ocultar ${category.name}`
                                : `Activar ${category.name}`
                            }
                            title={
                              category.active
                                ? 'Desactivar (ocultar temporalmente)'
                                : 'Activar (volver a mostrar)'
                            }
                          >
                            {category.active ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        )}

                        <button
                          type="button"
                          className="categories-manager__action"
                          onClick={() => openEditForm(category)}
                          aria-label={`Editar ${category.name}`}
                          title="Editar"
                        >
                          <Pencil size={16} />
                        </button>

                        {isDeleted ? (
                          <button
                            type="button"
                            className="categories-manager__action categories-manager__action--restore"
                            onClick={() => restoreMutation.mutate(category.id)}
                            disabled={restoreMutation.isPending}
                            aria-label={`Restaurar ${category.name}`}
                            title="Restaurar categoría"
                          >
                            <RotateCcw size={16} />
                          </button>
                        ) : confirmDeleteId === category.id ? (
                          <div className="categories-manager__confirm">
                            <button
                              type="button"
                              className="categories-manager__confirm-yes"
                              onClick={() => deleteMutation.mutate(category.id)}
                              disabled={deleteMutation.isPending}
                            >
                              Sí
                            </button>
                            <button
                              type="button"
                              className="categories-manager__confirm-no"
                              onClick={() => setConfirmDeleteId(null)}
                            >
                              No
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            className="categories-manager__action categories-manager__action--danger"
                            onClick={() => setConfirmDeleteId(category.id)}
                            aria-label={`Eliminar ${category.name}`}
                            title={
                              totalLinked > 0
                                ? 'Tiene productos o insumos vinculados (reasígnalos primero)'
                                : 'Eliminar categoría'
                            }
                          >
                            <Trash2 size={16} />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={Boolean(formMode)}
        onClose={closeForm}
        title={formMode === 'create' ? 'Nueva categoría' : 'Editar categoría'}
        panelClassName="categories-manager__modal-panel"
        className="categories-manager__modal"
      >
        <form className="categories-manager__form" onSubmit={handleSubmit}>
          {formError && <Alert>{formError}</Alert>}

          <div className="categories-manager__field">
            <label htmlFor="category-name">Nombre</label>
            <input
              id="category-name"
              type="text"
              value={form.name}
              onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
              placeholder="Ej. Combos Mixtos"
              required
              minLength={2}
              maxLength={60}
              disabled={saveMutation.isPending}
            />
          </div>

          <div className="categories-manager__field">
            <label htmlFor="category-order">Orden de visualización</label>
            <input
              id="category-order"
              type="number"
              step="1"
              value={form.sort_order}
              onChange={(e) => setForm((prev) => ({ ...prev, sort_order: e.target.value }))}
              disabled={saveMutation.isPending}
            />
          </div>

          <div className="categories-manager__scopes-field">
            <span className="categories-manager__scopes-label">¿Dónde se usa esta categoría?</span>
            <label className="categories-manager__checkbox">
              <input
                type="checkbox"
                checked={form.show_in_menu}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, show_in_menu: e.target.checked }))
                }
                disabled={saveMutation.isPending}
              />
              <span>Catálogo y Menú (productos en venta)</span>
            </label>
            <label className="categories-manager__checkbox">
              <input
                type="checkbox"
                checked={form.show_in_inventory}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, show_in_inventory: e.target.checked }))
                }
                disabled={saveMutation.isPending}
              />
              <span>Inventario (insumos y paquetería)</span>
            </label>
          </div>

          {formMode === 'edit' && (
            <label className="categories-manager__checkbox">
              <input
                type="checkbox"
                checked={form.active}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, active: e.target.checked }))
                }
                disabled={saveMutation.isPending}
              />
              <span>Categoría activa (visible en tienda, comandas y selectores)</span>
            </label>
          )}

          <div className="categories-manager__form-actions">
            <button
              type="button"
              className="categories-manager__cancel"
              onClick={closeForm}
              disabled={saveMutation.isPending}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="categories-manager__submit"
              disabled={saveMutation.isPending}
            >
              {saveMutation.isPending ? (
                <>
                  <Loader2 size={16} className="categories-manager__spinner" />
                  Guardando...
                </>
              ) : formMode === 'create' ? (
                'Crear categoría'
              ) : (
                'Guardar cambios'
              )}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default withAppProviders(CategoriesManager);
