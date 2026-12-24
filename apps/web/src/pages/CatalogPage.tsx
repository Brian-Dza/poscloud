import { formatCurrency } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, Plus, Search, Sliders, Tag, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface VariantItem {
  id: string;
  sku: string;
  barcode: string | null;
  variantName: string;
  basePrice: number;
  defaultCost: number;
  priceOverride: number | null;
  effectivePrice: number;
  stockQty: number;
  minStock: number;
  isActiveInBranch: boolean;
}

interface ProductItem {
  id: string;
  categoryId: string | null;
  categoryName: string | null;
  name: string;
  description: string | null;
  hasVariants: boolean;
  taxRate: number | null;
  effectiveTaxRate: number;
  variants: VariantItem[];
}

interface DraftVariant {
  id?: string;
  sku: string;
  barcode: string;
  variantName: string;
  basePrice: string;
  defaultCost: string;
}

export function CatalogPage() {
  const { tenant, activeBranch, activeBranchId, hasRole } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canEdit = hasRole('TENANT_ADMIN', 'BRANCH_MANAGER');

  const [search, setSearch] = useState('');
  const [catOpen, setCatOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [prodOpen, setProdOpen] = useState(false);
  const [editingProdId, setEditingProdId] = useState<string | null>(null);
  const [prodForm, setProdForm] = useState({
    name: '',
    description: '',
    categoryId: '',
    hasVariants: false,
    taxRate: '',
  });
  const [variantsForm, setVariantsForm] = useState<DraftVariant[]>([
    { sku: '', barcode: '', variantName: 'Estándar', basePrice: '', defaultCost: '0' },
  ]);

  const [overrideTarget, setOverrideTarget] = useState<{
    variant: VariantItem;
    productName: string;
  } | null>(null);
  const [overrideForm, setOverrideForm] = useState({
    priceOverride: '',
    minStock: '5',
    isActiveInBranch: true,
  });

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data: catsData } = useQuery({
    queryKey: ['categories'],
    queryFn: () =>
      apiRequest<{ categories: Array<{ id: string; name: string }> }>(
        '/api/catalog/categories',
      ),
  });

  const { data: prodsData, isLoading } = useQuery({
    queryKey: ['catalog-products', activeBranchId, search],
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeBranchId) p.set('branchId', activeBranchId);
      if (search.trim()) p.set('search', search.trim());
      return apiRequest<{ products: ProductItem[] }>(`/api/catalog/products?${p}`);
    },
  });

  const createCatMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/catalog/categories', {
        method: 'POST',
        body: { name: newCatName },
      }),
    onSuccess: () => {
      setNewCatName('');
      qc.invalidateQueries({ queryKey: ['categories'] });
      toast.success('Categoría creada.');
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const saveProdMut = useMutation({
    mutationFn: () => {
      const body = {
        name: prodForm.name,
        description: prodForm.description || null,
        categoryId: prodForm.categoryId || null,
        hasVariants: prodForm.hasVariants || variantsForm.length > 1,
        taxRate: prodForm.taxRate === '' ? null : Number(prodForm.taxRate),
        variants: variantsForm.map((v) => ({
          id: v.id,
          sku: v.sku,
          barcode: v.barcode || null,
          variantName: v.variantName || 'Estándar',
          basePrice: Number(v.basePrice),
          defaultCost: Number(v.defaultCost) || 0,
        })),
      };
      return editingProdId
        ? apiRequest(`/api/catalog/products/${editingProdId}`, { method: 'PATCH', body })
        : apiRequest('/api/catalog/products', { method: 'POST', body });
    },
    onSuccess: () => {
      toast.success(editingProdId ? 'Producto actualizado.' : 'Producto creado.');
      setProdOpen(false);
      qc.invalidateQueries({ queryKey: ['catalog-products'] });
      qc.invalidateQueries({ queryKey: ['pos-catalog'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const overrideMut = useMutation({
    mutationFn: () =>
      apiRequest(`/api/catalog/variants/${overrideTarget!.variant.id}/branch-override`, {
        method: 'PUT',
        body: {
          branchId: activeBranchId,
          priceOverride:
            overrideForm.priceOverride === ''
              ? null
              : Number(overrideForm.priceOverride),
          minStock: Number(overrideForm.minStock),
          isActiveInBranch: overrideForm.isActiveInBranch,
        },
      }),
    onSuccess: () => {
      toast.success(`Regla actualizada para ${activeBranch?.name}.`);
      setOverrideTarget(null);
      qc.invalidateQueries({ queryKey: ['catalog-products'] });
      qc.invalidateQueries({ queryKey: ['pos-catalog'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const openCreate = () => {
    setEditingProdId(null);
    setProdForm({ name: '', description: '', categoryId: '', hasVariants: false, taxRate: '' });
    setVariantsForm([{ sku: '', barcode: '', variantName: 'Estándar', basePrice: '', defaultCost: '0' }]);
    setProdOpen(true);
  };

  const openEdit = (p: ProductItem) => {
    setEditingProdId(p.id);
    setProdForm({
      name: p.name,
      description: p.description ?? '',
      categoryId: p.categoryId ?? '',
      hasVariants: p.hasVariants,
      taxRate: p.taxRate === null ? '' : String(p.taxRate),
    });
    setVariantsForm(
      p.variants.map((v) => ({
        id: v.id,
        sku: v.sku,
        barcode: v.barcode ?? '',
        variantName: v.variantName,
        basePrice: String(v.basePrice),
        defaultCost: String(v.defaultCost),
      })),
    );
    setProdOpen(true);
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Catálogo de Productos</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Precios base globales y sobrescritura opcional por sucursal ({activeBranch?.name})
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar nombre, SKU o barras..."
              className="rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm"
            />
          </div>
          {canEdit && (
            <>
              <button
                onClick={() => setCatOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-sm font-medium text-slate-700"
              >
                <Tag className="h-4 w-4" />
                Categorías
              </button>
              <button
                onClick={openCreate}
                className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm"
              >
                <Plus className="h-4 w-4" />
                Nuevo Producto
              </button>
            </>
          )}
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Producto / Variantes</th>
                <th className="text-left px-4 py-3">Categoría</th>
                <th className="text-center px-4 py-3">IVA</th>
                <th className="text-right px-4 py-3">Precio Base</th>
                <th className="text-right px-4 py-3">Precio Sede</th>
                <th className="text-right px-4 py-3">Stock Sede</th>
                {canEdit && <th className="text-right px-4 py-3">Acciones</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                    Cargando catálogo...
                  </td>
                </tr>
              )}
              {prodsData?.products.map((p) => (
                <React.Fragment key={p.id}>
                  <tr className="bg-slate-50/50">
                    <td className="px-4 py-2.5 font-semibold text-slate-900">
                      {p.name}
                      {p.hasVariants && (
                        <Badge tone="indigo" className="ml-2">
                          {p.variants.length} variantes
                        </Badge>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{p.categoryName ?? 'Sin categoría'}</td>
                    <td className="px-4 py-2.5 text-center">
                      <Badge tone={p.effectiveTaxRate === 0 ? 'sky' : 'slate'}>
                        {p.effectiveTaxRate === 0 ? 'Exento 0%' : `${p.effectiveTaxRate}%`}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5" colSpan={3}></td>
                    {canEdit && (
                      <td className="px-4 py-2.5 text-right">
                        <button
                          onClick={() => openEdit(p)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 px-2.5 py-1 text-xs font-medium"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                          Editar
                        </button>
                      </td>
                    )}
                  </tr>
                  {p.variants.map((v) => (
                    <tr key={v.id} className="hover:bg-slate-50">
                      <td className="pl-8 pr-4 py-2 text-xs">
                        <span className="font-medium text-slate-800">{v.variantName}</span>
                        <span className="ml-2 font-mono-num text-slate-500">{v.sku}</span>
                        {v.barcode && (
                          <span className="ml-2 font-mono-num text-slate-400">#{v.barcode}</span>
                        )}
                        {!v.isActiveInBranch && (
                          <Badge tone="rose" className="ml-2">Inactivo en sede</Badge>
                        )}
                      </td>
                      <td className="px-4 py-2"></td>
                      <td className="px-4 py-2"></td>
                      <td className="px-4 py-2 text-right font-mono-num text-slate-600">
                        {fmt(v.basePrice)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num font-semibold">
                        <span className={v.priceOverride !== null ? 'text-indigo-700' : 'text-slate-900'}>
                          {fmt(v.effectivePrice)}
                        </span>
                        {v.priceOverride !== null && (
                          <span className="ml-1 text-[10px] text-indigo-500 font-normal">(sede)</span>
                        )}
                      </td>
                      <td className="px-4 py-2 text-right font-mono-num">
                        <span className={v.stockQty <= v.minStock ? 'text-amber-600 font-bold' : 'text-slate-800'}>
                          {v.stockQty}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="px-4 py-2 text-right">
                          <button
                            onClick={() => {
                              setOverrideTarget({ variant: v, productName: p.name });
                              setOverrideForm({
                                priceOverride: v.priceOverride !== null ? String(v.priceOverride) : '',
                                minStock: String(v.minStock),
                                isActiveInBranch: v.isActiveInBranch,
                              });
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 text-indigo-700 hover:bg-indigo-50 px-2.5 py-1 text-xs font-medium"
                          >
                            <Sliders className="h-3 w-3" />
                            Precio Sede
                          </button>
                        </td>
                      )}
                    </tr>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Categories Modal */}
      <Modal open={catOpen} onClose={() => setCatOpen(false)} title="Categorías" size="sm">
        <div className="space-y-4">
          <form onSubmit={(e) => { e.preventDefault(); createCatMut.mutate(); }} className="flex gap-2">
            <input required value={newCatName} onChange={(e) => setNewCatName(e.target.value)} placeholder="Nueva categoría..." className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            <button type="submit" className="rounded-xl bg-indigo-600 text-white px-4 py-2 text-sm font-semibold">Crear</button>
          </form>
          <ul className="divide-y divide-slate-100 border border-slate-200 rounded-xl">
            {catsData?.categories.map((c) => (
              <li key={c.id} className="px-3.5 py-2.5 text-sm font-medium text-slate-800">{c.name}</li>
            ))}
          </ul>
        </div>
      </Modal>

      {/* Product Create/Edit Modal */}
      <Modal
        open={prodOpen}
        onClose={() => setProdOpen(false)}
        title={editingProdId ? 'Editar Producto' : 'Nuevo Producto'}
        size="lg"
      >
        <form onSubmit={(e) => { e.preventDefault(); saveProdMut.mutate(); }} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre *</label>
              <input required value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Categoría</label>
              <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
                <option value="">Sin categoría</option>
                {catsData?.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">IVA % (vacío = heredar sucursal/empresa)</label>
              <input type="number" min="0" max="50" step="0.01" value={prodForm.taxRate} onChange={(e) => setProdForm({ ...prodForm, taxRate: e.target.value })} placeholder={`Hereda ${tenant?.defaultTaxRate}%`} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
              <input type="checkbox" checked={prodForm.hasVariants} onChange={(e) => setProdForm({ ...prodForm, hasVariants: e.target.checked })} className="rounded border-slate-300" />
              Producto con múltiples variantes (talla/color)
            </label>
            {prodForm.hasVariants && (
              <button
                type="button"
                onClick={() =>
                  setVariantsForm((prev) => [
                    ...prev,
                    { sku: '', barcode: '', variantName: '', basePrice: '', defaultCost: '0' },
                  ])
                }
                className="text-xs font-semibold text-indigo-600 hover:underline inline-flex items-center gap-1"
              >
                <Plus className="h-3.5 w-3.5" /> Agregar variante
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {variantsForm.map((v, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-end rounded-xl border border-slate-200 bg-slate-50 p-3">
                <div className="col-span-3">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">SKU *</label>
                  <input required value={v.sku} onChange={(e) => { const next = [...variantsForm]; next[idx] = { ...v, sku: e.target.value.toUpperCase() }; setVariantsForm(next); }} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num" />
                </div>
                <div className="col-span-3">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Código barras</label>
                  <input value={v.barcode} onChange={(e) => { const next = [...variantsForm]; next[idx] = { ...v, barcode: e.target.value }; setVariantsForm(next); }} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono-num" />
                </div>
                <div className="col-span-2">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Variante</label>
                  <input value={v.variantName} onChange={(e) => { const next = [...variantsForm]; next[idx] = { ...v, variantName: e.target.value }; setVariantsForm(next); }} className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs" />
                </div>
                <div className="col-span-2">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Precio *</label>
                  <input type="number" min="0" step="any" required value={v.basePrice} onChange={(e) => { const next = [...variantsForm]; next[idx] = { ...v, basePrice: e.target.value }; setVariantsForm(next); }} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-num" />
                </div>
                <div className="col-span-1">
                  <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Costo</label>
                  <input type="number" min="0" step="any" value={v.defaultCost} onChange={(e) => { const next = [...variantsForm]; next[idx] = { ...v, defaultCost: e.target.value }; setVariantsForm(next); }} className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-mono-num" />
                </div>
                <div className="col-span-1 flex justify-end">
                  {variantsForm.length > 1 && !v.id && (
                    <button type="button" onClick={() => setVariantsForm((p) => p.filter((_, i) => i !== idx))} className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setProdOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium">Cancelar</button>
            <button type="submit" disabled={saveProdMut.isPending} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 text-sm font-semibold">Guardar Producto</button>
          </div>
        </form>
      </Modal>

      {/* Branch Override Modal */}
      <Modal
        open={Boolean(overrideTarget)}
        onClose={() => setOverrideTarget(null)}
        title={`Precio y Disponibilidad en ${activeBranch?.name ?? ''}`}
        subtitle={`${overrideTarget?.productName ?? ''} — ${overrideTarget?.variant.sku ?? ''}`}
        size="sm"
      >
        <form onSubmit={(e) => { e.preventDefault(); overrideMut.mutate(); }} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Precio especial en sucursal (vacío = usar precio base {fmt(overrideTarget?.variant.basePrice ?? 0)})
            </label>
            <input type="number" min="0" step="any" value={overrideForm.priceOverride} onChange={(e) => setOverrideForm({ ...overrideForm, priceOverride: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Stock mínimo (alerta)</label>
            <input type="number" min="0" value={overrideForm.minStock} onChange={(e) => setOverrideForm({ ...overrideForm, minStock: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
            <input type="checkbox" checked={overrideForm.isActiveInBranch} onChange={(e) => setOverrideForm({ ...overrideForm, isActiveInBranch: e.target.checked })} className="rounded border-slate-300" />
            Disponible para venta en esta sucursal
          </label>
          <button type="submit" disabled={overrideMut.isPending} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 text-sm font-semibold">Guardar Regla</button>
        </form>
      </Modal>
    </div>
  );
}
