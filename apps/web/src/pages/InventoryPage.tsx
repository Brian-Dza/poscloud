import {
  formatCurrency,
  MOVEMENT_TYPE_LABELS,
  type MovementType,
} from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ArrowUpDown, Download, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest, downloadCsv } from '../lib/api';

interface StockItem {
  id: string;
  branchId: string;
  branchName: string;
  variantId: string;
  productName: string;
  variantName: string;
  hasVariants: boolean;
  sku: string;
  quantity: number;
  minStock: number;
  averageCost: number;
  effectivePrice: number;
  stockValue: number;
  isLowStock: boolean;
  inTransitOut: number;
  inTransitIn: number;
}

interface MovementRow {
  id: string;
  branchName: string;
  sku: string;
  productName: string;
  variantName: string;
  type: MovementType;
  quantityDelta: number;
  balanceAfter: number;
  unitCost: number;
  reason: string | null;
  createdByName: string | null;
  createdAt: string;
}

export function InventoryPage() {
  const { tenant, activeBranchId, hasRole } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const canAdjust = hasRole('TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK');

  const [tab, setTab] = useState<'stock' | 'kardex'>('stock');
  const [search, setSearch] = useState('');
  const [lowOnly, setLowOnly] = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [adjItem, setAdjItem] = useState<StockItem | null>(null);
  const [adjForm, setAdjForm] = useState({
    type: 'ADJUSTMENT_IN' as 'ADJUSTMENT_IN' | 'ADJUSTMENT_OUT',
    quantity: '1',
    unitCost: '',
    reason: '',
  });

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data: stockData, isLoading: stockLoading } = useQuery({
    queryKey: ['inventory', activeBranchId, lowOnly],
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeBranchId) p.set('branchId', activeBranchId);
      if (lowOnly) p.set('lowStockOnly', 'true');
      return apiRequest<{ items: StockItem[] }>(`/api/inventory?${p}`);
    },
  });

  const { data: movData, isLoading: movLoading } = useQuery({
    queryKey: ['inventory-movements', activeBranchId, typeFilter],
    enabled: tab === 'kardex',
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeBranchId) p.set('branchId', activeBranchId);
      if (typeFilter) p.set('type', typeFilter);
      return apiRequest<{ movements: MovementRow[] }>(`/api/inventory/movements?${p}`);
    },
  });

  const adjMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/inventory/adjustments', {
        method: 'POST',
        body: {
          branchId: adjItem!.branchId,
          variantId: adjItem!.variantId,
          type: adjForm.type,
          quantity: Number(adjForm.quantity),
          unitCost: adjForm.unitCost === '' ? undefined : Number(adjForm.unitCost),
          reason: adjForm.reason,
        },
      }),
    onSuccess: () => {
      toast.success('Ajuste registrado en inventario y kardex.');
      setAdjItem(null);
      qc.invalidateQueries({ queryKey: ['inventory'] });
      qc.invalidateQueries({ queryKey: ['inventory-movements'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const filteredStock = (stockData?.items ?? []).filter(
    (i) =>
      !search.trim() ||
      i.productName.toLowerCase().includes(search.toLowerCase()) ||
      i.sku.toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Inventario y Kardex</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Existencias reales, stock en tránsito, alertas mínimas y trazabilidad de costos promedio
          </p>
        </div>
        {canAdjust && (
          <div className="flex gap-2">
            <button
              onClick={() =>
                void downloadCsv(
                  `/api/reports/export/inventory.csv${activeBranchId ? `?branchId=${activeBranchId}` : ''}`,
                  'inventario.csv',
                )
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-sm font-medium"
            >
              <Download className="h-4 w-4" />
              Exportar CSV
            </button>
          </div>
        )}
      </div>

      {/* Tabs + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1">
          <button
            onClick={() => setTab('stock')}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors ${tab === 'stock' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            Existencias
          </button>
          <button
            onClick={() => setTab('kardex')}
            className={`px-4 py-1.5 rounded-lg text-sm font-semibold transition-colors ${tab === 'kardex' ? 'bg-indigo-600 text-white' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            Kardex (Movimientos)
          </button>
        </div>

        {tab === 'stock' ? (
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar SKU o producto..."
                className="rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm"
              />
            </div>
            <label className="inline-flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-800 cursor-pointer">
              <input
                type="checkbox"
                checked={lowOnly}
                onChange={(e) => setLowOnly(e.target.checked)}
                className="rounded"
              />
              <AlertTriangle className="h-3.5 w-3.5" />
              Solo stock bajo
            </label>
          </div>
        ) : (
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="">Todos los tipos</option>
            {Object.entries(MOVEMENT_TYPE_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </select>
        )}
      </div>

      {tab === 'stock' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3">SKU / Producto</th>
                  <th className="text-right px-4 py-3">Disponible</th>
                  <th className="text-center px-4 py-3">Tránsito</th>
                  <th className="text-right px-4 py-3">Mínimo</th>
                  <th className="text-right px-4 py-3">Costo Prom.</th>
                  <th className="text-right px-4 py-3">Valor Inv.</th>
                  {canAdjust && <th className="text-right px-4 py-3">Ajuste</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockLoading && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">Cargando stock...</td>
                  </tr>
                )}
                {filteredStock.map((it) => (
                  <tr key={it.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">
                        {it.hasVariants ? `${it.productName} (${it.variantName})` : it.productName}
                      </p>
                      <p className="text-xs font-mono-num text-slate-500">{it.sku}</p>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num">
                      <span
                        className={`font-bold ${
                          it.quantity <= 0
                            ? 'text-rose-600'
                            : it.isLowStock
                              ? 'text-amber-600'
                              : 'text-slate-900'
                        }`}
                      >
                        {it.quantity}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center text-xs font-mono-num">
                      {it.inTransitOut > 0 && <Badge tone="amber">-{it.inTransitOut} sal.</Badge>}
                      {it.inTransitIn > 0 && <Badge tone="indigo">+{it.inTransitIn} ent.</Badge>}
                      {it.inTransitOut === 0 && it.inTransitIn === 0 && <span className="text-slate-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-500">{it.minStock}</td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-700">{fmt(it.averageCost)}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-semibold text-slate-900">{fmt(it.stockValue)}</td>
                    {canAdjust && (
                      <td className="px-4 py-3 text-right">
                        <button
                          onClick={() => {
                            setAdjItem(it);
                            setAdjForm({
                              type: 'ADJUSTMENT_IN',
                              quantity: '1',
                              unitCost: String(it.averageCost),
                              reason: '',
                            });
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium"
                        >
                          <ArrowUpDown className="h-3.5 w-3.5" />
                          Ajustar
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3">Fecha / Usuario</th>
                  <th className="text-left px-4 py-3">Tipo</th>
                  <th className="text-left px-4 py-3">SKU / Producto</th>
                  <th className="text-right px-4 py-3">Delta</th>
                  <th className="text-right px-4 py-3">Saldo</th>
                  <th className="text-right px-4 py-3">Costo U.</th>
                  <th className="text-left px-4 py-3">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {movLoading && (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500">Cargando kardex...</td>
                  </tr>
                )}
                {movData?.movements.map((m) => (
                  <tr key={m.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 text-xs">
                      <p className="font-medium text-slate-900">{new Date(m.createdAt).toLocaleString('es-CO')}</p>
                      <p className="text-slate-500">{m.createdByName ?? 'Sistema'}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge
                        tone={
                          m.quantityDelta > 0
                            ? 'emerald'
                            : m.quantityDelta < 0
                              ? 'rose'
                              : 'amber'
                        }
                      >
                        {MOVEMENT_TYPE_LABELS[m.type]}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-xs">
                      <span className="font-semibold text-slate-800">{m.productName}</span>
                      <span className="ml-1.5 font-mono-num text-slate-500">{m.sku}</span>
                    </td>
                    <td className={`px-4 py-2.5 text-right font-mono-num font-bold ${m.quantityDelta > 0 ? 'text-emerald-600' : m.quantityDelta < 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                      {m.quantityDelta > 0 ? `+${m.quantityDelta}` : m.quantityDelta}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-semibold">{m.balanceAfter}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-slate-600">{fmt(m.unitCost)}</td>
                    <td className="px-4 py-2.5 text-xs text-slate-600 max-w-xs truncate">{m.reason ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Manual Adjustment Modal */}
      <Modal
        open={Boolean(adjItem)}
        onClose={() => setAdjItem(null)}
        title={`Ajuste Manual — ${adjItem?.sku ?? ''}`}
        subtitle={`Saldo actual: ${adjItem?.quantity ?? 0} unidades`}
        size="sm"
      >
        <form onSubmit={(e) => { e.preventDefault(); adjMut.mutate(); }} className="space-y-3.5">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setAdjForm({ ...adjForm, type: 'ADJUSTMENT_IN' })}
              className={`rounded-xl border py-2.5 text-xs font-semibold ${adjForm.type === 'ADJUSTMENT_IN' ? 'bg-emerald-50 border-emerald-400 text-emerald-800' : 'border-slate-200 text-slate-600'}`}
            >
              <Plus className="h-3.5 w-3.5 inline mr-1" /> Entrada (+)
            </button>
            <button
              type="button"
              onClick={() => setAdjForm({ ...adjForm, type: 'ADJUSTMENT_OUT' })}
              className={`rounded-xl border py-2.5 text-xs font-semibold ${adjForm.type === 'ADJUSTMENT_OUT' ? 'bg-rose-50 border-rose-400 text-rose-800' : 'border-slate-200 text-slate-600'}`}
            >
              Salida (-)
            </button>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Cantidad *</label>
            <input type="number" min={1} required value={adjForm.quantity} onChange={(e) => setAdjForm({ ...adjForm, quantity: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          {adjForm.type === 'ADJUSTMENT_IN' && (
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Costo unitario (opcional)</label>
              <input type="number" min="0" step="any" value={adjForm.unitCost} onChange={(e) => setAdjForm({ ...adjForm, unitCost: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
            </div>
          )}
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Motivo auditable *</label>
            <textarea required minLength={3} rows={2} value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder="Ej. Conteo físico cíclico, merma por vencimiento..." className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" disabled={adjMut.isPending} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 text-sm font-semibold">Aplicar Ajuste</button>
        </form>
      </Modal>
    </div>
  );
}
