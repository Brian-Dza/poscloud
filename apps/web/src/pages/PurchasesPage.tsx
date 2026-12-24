import {
  formatCurrency,
  PURCHASE_STATUS_LABELS,
  type PurchaseStatus,
} from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Plus, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface Supplier {
  id: string;
  name: string;
  taxId: string | null;
  email: string | null;
  phone: string | null;
}

interface PurchaseOrderRow {
  id: string;
  orderNumber: string;
  supplierName: string;
  branchName: string;
  status: PurchaseStatus;
  totalAmount: number;
  createdAt: string;
}

interface PurchaseOrderDetail extends PurchaseOrderRow {
  items: Array<{
    id: string;
    variantId: string;
    sku: string;
    productName: string;
    orderedQty: number;
    receivedQty: number;
    unitCost: number;
  }>;
}

export function PurchasesPage() {
  const { tenant, branches, activeBranchId } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [tab, setTab] = useState<'orders' | 'suppliers'>('orders');
  const [supOpen, setSupOpen] = useState(false);
  const [supForm, setSupForm] = useState({ name: '', taxId: '', email: '', phone: '' });
  const [poOpen, setPoOpen] = useState(false);
  const [poForm, setPoForm] = useState({ supplierId: '', branchId: activeBranchId, notes: '', orderImmediately: true });
  const [poItems, setPoItems] = useState<Array<{ variantId: string; orderedQty: number; unitCost: number }>>([]);
  const [receiveTarget, setReceiveTarget] = useState<PurchaseOrderDetail | null>(null);
  const [receiveMap, setReceiveMap] = useState<Record<string, { qty: number; cost: number }>>({});

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data: supsData } = useQuery({
    queryKey: ['suppliers'],
    queryFn: () => apiRequest<{ suppliers: Supplier[] }>('/api/purchases/suppliers'),
  });

  const { data: ordersData } = useQuery({
    queryKey: ['purchase-orders', activeBranchId],
    queryFn: () =>
      apiRequest<{ orders: PurchaseOrderRow[] }>(
        `/api/purchases/orders${activeBranchId ? `?branchId=${activeBranchId}` : ''}`,
      ),
  });

  const { data: invData } = useQuery({
    queryKey: ['inventory-for-po', poForm.branchId || activeBranchId],
    enabled: poOpen,
    queryFn: () =>
      apiRequest<{
        items: Array<{ variantId: string; sku: string; productName: string; averageCost: number }>;
      }>(`/api/inventory?branchId=${poForm.branchId || activeBranchId}`),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['suppliers'] });
    qc.invalidateQueries({ queryKey: ['purchase-orders'] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
  };

  const createSupMut = useMutation({
    mutationFn: () => apiRequest('/api/purchases/suppliers', { method: 'POST', body: supForm }),
    onSuccess: () => {
      toast.success('Proveedor registrado.');
      setSupOpen(false);
      setSupForm({ name: '', taxId: '', email: '', phone: '' });
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const createPoMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/purchases/orders', {
        method: 'POST',
        body: { ...poForm, items: poItems },
      }),
    onSuccess: () => {
      toast.success('Orden de compra creada.');
      setPoOpen(false);
      setPoItems([]);
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const markOrderedMut = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/purchases/orders/${id}/order`, { method: 'POST' }),
    onSuccess: () => { toast.success('Orden marcada como ordenada.'); refresh(); },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const receiveMut = useMutation({
    mutationFn: () =>
      apiRequest(`/api/purchases/orders/${receiveTarget!.id}/receive`, {
        method: 'POST',
        body: {
          items: Object.entries(receiveMap)
            .filter(([, v]) => v.qty > 0)
            .map(([variantId, v]) => ({
              variantId,
              receivedQty: v.qty,
              unitCost: v.cost,
            })),
        },
      }),
    onSuccess: () => {
      toast.success('Mercancía recibida y costo promedio ponderado actualizado.');
      setReceiveTarget(null);
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const openReceive = async (id: string) => {
    const res = await apiRequest<{ order: PurchaseOrderDetail }>(`/api/purchases/orders/${id}`);
    const map: Record<string, { qty: number; cost: number }> = {};
    for (const it of res.order.items) {
      map[it.variantId] = { qty: Math.max(0, it.orderedQty - it.receivedQty), cost: it.unitCost };
    }
    setReceiveMap(map);
    setReceiveTarget(res.order);
  };

  const toneFor = (st: PurchaseStatus) =>
    st === 'RECEIVED' ? 'emerald' : st === 'PARTIALLY_RECEIVED' ? 'amber' : st === 'ORDERED' ? 'indigo' : st === 'CANCELLED' ? 'rose' : 'slate';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Proveedores y Compras</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Recepción parcial o total con recálculo automático de Costo Promedio Ponderado
          </p>
        </div>
        <div className="flex gap-2">
          <button onClick={() => setSupOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 px-3.5 py-2 text-sm font-medium">
            <Plus className="h-4 w-4" /> Nuevo Proveedor
          </button>
          <button
            onClick={() => {
              setPoForm({ supplierId: supsData?.suppliers[0]?.id ?? '', branchId: activeBranchId, notes: '', orderImmediately: true });
              setPoItems([]);
              setPoOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm"
          >
            <Plus className="h-4 w-4" /> Nueva Orden
          </button>
        </div>
      </div>

      <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1">
        <button onClick={() => setTab('orders')} className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === 'orders' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Órdenes de Compra</button>
        <button onClick={() => setTab('suppliers')} className={`px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === 'suppliers' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>Proveedores</button>
      </div>

      {tab === 'orders' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Orden</th>
                <th className="text-left px-4 py-3">Proveedor</th>
                <th className="text-left px-4 py-3">Sucursal</th>
                <th className="text-left px-4 py-3">Estado</th>
                <th className="text-right px-4 py-3">Total</th>
                <th className="text-right px-4 py-3">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ordersData?.orders.map((o) => (
                <tr key={o.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-mono-num font-semibold text-slate-900">{o.orderNumber}</p>
                    <p className="text-xs text-slate-500">{new Date(o.createdAt).toLocaleDateString('es-CO')}</p>
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-800">{o.supplierName}</td>
                  <td className="px-4 py-3 text-slate-600">{o.branchName}</td>
                  <td className="px-4 py-3"><Badge tone={toneFor(o.status)}>{PURCHASE_STATUS_LABELS[o.status]}</Badge></td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold">{fmt(o.totalAmount)}</td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      {o.status === 'DRAFT' && (
                        <button onClick={() => markOrderedMut.mutate(o.id)} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 text-white px-2.5 py-1.5 text-xs font-semibold">
                          <Send className="h-3.5 w-3.5" /> Ordenar
                        </button>
                      )}
                      {(o.status === 'ORDERED' || o.status === 'PARTIALLY_RECEIVED') && (
                        <button onClick={() => void openReceive(o.id)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white px-2.5 py-1.5 text-xs font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Recibir
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Nombre</th>
                <th className="text-left px-4 py-3">NIT / ID</th>
                <th className="text-left px-4 py-3">Correo</th>
                <th className="text-left px-4 py-3">Teléfono</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {supsData?.suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-semibold text-slate-900">{s.name}</td>
                  <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{s.taxId ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{s.email ?? '—'}</td>
                  <td className="px-4 py-3 text-slate-600">{s.phone ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* New Supplier */}
      <Modal open={supOpen} onClose={() => setSupOpen(false)} title="Nuevo Proveedor" size="sm">
        <form onSubmit={(e) => { e.preventDefault(); createSupMut.mutate(); }} className="space-y-3">
          <input required placeholder="Nombre / Razón social *" value={supForm.name} onChange={(e) => setSupForm({ ...supForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="NIT / ID Fiscal" value={supForm.taxId} onChange={(e) => setSupForm({ ...supForm, taxId: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input type="email" placeholder="Correo electrónico" value={supForm.email} onChange={(e) => setSupForm({ ...supForm, email: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Teléfono" value={supForm.phone} onChange={(e) => setSupForm({ ...supForm, phone: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-semibold">Guardar Proveedor</button>
        </form>
      </Modal>

      {/* New PO */}
      <Modal open={poOpen} onClose={() => setPoOpen(false)} title="Nueva Orden de Compra" size="lg">
        <form onSubmit={(e) => { e.preventDefault(); createPoMut.mutate(); }} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <select required value={poForm.supplierId} onChange={(e) => setPoForm({ ...poForm, supplierId: e.target.value })} className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
              <option value="">Selecciona proveedor</option>
              {supsData?.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <select required value={poForm.branchId} onChange={(e) => setPoForm({ ...poForm, branchId: e.target.value })} className="rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <div className="flex justify-between">
              <span className="text-xs font-semibold text-slate-700">Líneas de compra</span>
              <button
                type="button"
                onClick={() => {
                  const first = invData?.items[0];
                  if (first) setPoItems((p) => [...p, { variantId: first.variantId, orderedQty: 10, unitCost: first.averageCost }]);
                }}
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                + Agregar producto
              </button>
            </div>
            {poItems.map((it, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select value={it.variantId} onChange={(e) => { const n = [...poItems]; n[idx] = { ...it, variantId: e.target.value }; setPoItems(n); }} className="col-span-6 rounded-lg border border-slate-300 px-2 py-2 text-xs bg-white">
                  {invData?.items.map((opt) => <option key={opt.variantId} value={opt.variantId}>{opt.sku} — {opt.productName}</option>)}
                </select>
                <input type="number" min={1} value={it.orderedQty} onChange={(e) => { const n = [...poItems]; n[idx] = { ...it, orderedQty: Math.max(1, Number(e.target.value) || 1) }; setPoItems(n); }} placeholder="Cant." className="col-span-2 rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono-num" />
                <input type="number" min="0" step="any" value={it.unitCost} onChange={(e) => { const n = [...poItems]; n[idx] = { ...it, unitCost: Number(e.target.value) || 0 }; setPoItems(n); }} placeholder="Costo U." className="col-span-3 rounded-lg border border-slate-300 px-2 py-2 text-xs font-mono-num" />
                <button type="button" onClick={() => setPoItems((p) => p.filter((_, i) => i !== idx))} className="col-span-1 text-rose-500 p-1"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
          <button type="submit" disabled={poItems.length === 0 || !poForm.supplierId || createPoMut.isPending} className="w-full rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-semibold">Crear Orden de Compra</button>
        </form>
      </Modal>

      {/* Receive PO */}
      <Modal open={Boolean(receiveTarget)} onClose={() => setReceiveTarget(null)} title={`Recibir ${receiveTarget?.orderNumber ?? ''}`} subtitle="Puedes recibir parcial o totalmente; el costo promedio ponderado se recalculará automáticamente" size="lg">
        {receiveTarget && (
          <form onSubmit={(e) => { e.preventDefault(); receiveMut.mutate(); }} className="space-y-3">
            {receiveTarget.items.map((it) => {
              const pending = it.orderedQty - it.receivedQty;
              const row = receiveMap[it.variantId] ?? { qty: 0, cost: it.unitCost };
              return (
                <div key={it.id} className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-semibold text-sm">{it.productName} ({it.sku})</p>
                    <p className="text-xs text-slate-500 font-mono-num">Ordenado: {it.orderedQty} · Recibido: {it.receivedQty} · Pendiente: {pending}</p>
                  </div>
                  {pending > 0 ? (
                    <div className="flex items-center gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500">Cant. recibir</label>
                        <input type="number" min={0} max={pending} value={row.qty} onChange={(e) => setReceiveMap((p) => ({ ...p, [it.variantId]: { ...row, qty: Math.min(pending, Math.max(0, Number(e.target.value) || 0)) } }))} className="w-20 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono-num" />
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500">Costo U.</label>
                        <input type="number" min="0" step="any" value={row.cost} onChange={(e) => setReceiveMap((p) => ({ ...p, [it.variantId]: { ...row, cost: Number(e.target.value) || 0 } }))} className="w-28 rounded-lg border border-slate-300 px-2 py-1 text-xs font-mono-num" />
                      </div>
                    </div>
                  ) : <Badge tone="emerald">Completo</Badge>}
                </div>
              );
            })}
            <button type="submit" disabled={receiveMut.isPending} className="w-full rounded-xl bg-emerald-600 text-white py-2.5 text-sm font-semibold">Confirmar Recepción</button>
          </form>
        )}
      </Modal>
    </div>
  );
}
