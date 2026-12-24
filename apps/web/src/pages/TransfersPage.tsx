import {
  TRANSFER_STATUS_LABELS,
  type TransferStatus,
} from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, CheckCircle2, Plus, Send, Trash2, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface TransferSummary {
  id: string;
  transferNumber: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  status: TransferStatus;
  notes: string | null;
  lineCount: number;
  totalSent: number;
  totalReceived: number;
  totalDamaged: number;
  createdAt: string;
}

interface TransferDetail extends TransferSummary {
  items: Array<{
    id: string;
    variantId: string;
    sku: string;
    productName: string;
    variantName: string;
    sentQty: number;
    receivedQty: number;
    damagedQty: number;
    discrepancyNote: string | null;
  }>;
}

export function TransfersPage() {
  const { branches, activeBranchId } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [fromBranchId, setFromBranchId] = useState(activeBranchId);
  const [toBranchId, setToBranchId] = useState('');
  const [notes, setNotes] = useState('');
  const [draftItems, setDraftItems] = useState<Array<{ variantId: string; sentQty: number }>>([]);

  const [receiveTarget, setReceiveTarget] = useState<TransferDetail | null>(null);
  const [receiveRows, setReceiveRows] = useState<
    Record<string, { receivedQty: number; damagedQty: number; discrepancyNote: string }>
  >({});

  const { data, isLoading } = useQuery({
    queryKey: ['transfers', statusFilter],
    queryFn: () => {
      const p = statusFilter ? `?status=${statusFilter}` : '';
      return apiRequest<{ transfers: TransferSummary[] }>(`/api/transfers${p}`);
    },
  });

  const { data: originStock } = useQuery({
    queryKey: ['inventory', fromBranchId],
    enabled: createOpen && Boolean(fromBranchId),
    queryFn: () =>
      apiRequest<{
        items: Array<{ variantId: string; sku: string; productName: string; variantName: string; quantity: number }>;
      }>(`/api/inventory?branchId=${fromBranchId}`),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['transfers'] });
    qc.invalidateQueries({ queryKey: ['inventory'] });
    qc.invalidateQueries({ queryKey: ['reports-overview'] });
  };

  const createMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/transfers', {
        method: 'POST',
        body: { fromBranchId, toBranchId, notes: notes || undefined, items: draftItems },
      }),
    onSuccess: () => {
      toast.success('Borrador de transferencia creado.');
      setCreateOpen(false);
      setDraftItems([]);
      setNotes('');
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const dispatchMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/transfers/${id}/dispatch`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Transferencia despachada y marcada EN TRÁNSITO.');
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const cancelMut = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/transfers/${id}/cancel`, { method: 'POST' }),
    onSuccess: () => {
      toast.success('Transferencia cancelada.');
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const receiveMut = useMutation({
    mutationFn: () =>
      apiRequest(`/api/transfers/${receiveTarget!.id}/receive`, {
        method: 'POST',
        body: {
          items: receiveTarget!.items.map((it) => ({
            variantId: it.variantId,
            receivedQty: receiveRows[it.variantId]?.receivedQty ?? it.sentQty,
            damagedQty: receiveRows[it.variantId]?.damagedQty ?? 0,
            discrepancyNote: receiveRows[it.variantId]?.discrepancyNote || undefined,
          })),
        },
      }),
    onSuccess: () => {
      toast.success('Recepción registrada en inventario destino.');
      setReceiveTarget(null);
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const openReceive = async (id: string) => {
    try {
      const res = await apiRequest<{ transfer: TransferDetail }>(`/api/transfers/${id}`);
      const map: Record<string, { receivedQty: number; damagedQty: number; discrepancyNote: string }> = {};
      for (const it of res.transfer.items) {
        map[it.variantId] = { receivedQty: it.sentQty, damagedQty: 0, discrepancyNote: '' };
      }
      setReceiveRows(map);
      setReceiveTarget(res.transfer);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Error');
    }
  };

  const badgeTone = (st: TransferStatus) =>
    st === 'IN_TRANSIT'
      ? 'indigo'
      : st === 'RECEIVED'
        ? 'emerald'
        : st === 'RECEIVED_WITH_DISCREPANCY'
          ? 'amber'
          : st === 'CANCELLED'
            ? 'rose'
            : 'slate';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Transferencias entre Sucursales</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Flujo en 2 pasos: origen despacha (En tránsito) y destino confirma recepción o reporta faltantes/daños
          </p>
        </div>
        <button
          onClick={() => {
            setFromBranchId(activeBranchId || branches[0]?.id || '');
            setToBranchId(branches.find((b) => b.id !== activeBranchId)?.id ?? '');
            setDraftItems([]);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Nueva Transferencia
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {['', 'DRAFT', 'IN_TRANSIT', 'RECEIVED', 'RECEIVED_WITH_DISCREPANCY', 'CANCELLED'].map((st) => (
          <button
            key={st || 'all'}
            onClick={() => setStatusFilter(st)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors ${
              statusFilter === st
                ? 'bg-indigo-600 border-indigo-600 text-white'
                : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {st ? TRANSFER_STATUS_LABELS[st as TransferStatus] : 'Todas'}
          </button>
        ))}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Número / Fecha</th>
                <th className="text-left px-4 py-3">Ruta</th>
                <th className="text-left px-4 py-3">Estado</th>
                <th className="text-center px-4 py-3">Enviadas / Recibidas / Dañadas</th>
                <th className="text-right px-4 py-3">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">Cargando transferencias...</td>
                </tr>
              )}
              {(data?.transfers ?? []).length === 0 && !isLoading && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-400">Sin transferencias en este filtro.</td>
                </tr>
              )}
              {data?.transfers.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-mono-num font-semibold text-slate-900">{t.transferNumber}</p>
                    <p className="text-xs text-slate-500">{new Date(t.createdAt).toLocaleString('es-CO')}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="font-medium text-slate-800">{t.fromBranchName}</span>
                    <ArrowRight className="inline h-3.5 w-3.5 mx-1.5 text-slate-400" />
                    <span className="font-medium text-slate-800">{t.toBranchName}</span>
                    {t.notes && <p className="text-xs text-slate-500 mt-0.5 truncate max-w-xs">{t.notes}</p>}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={badgeTone(t.status)}>{TRANSFER_STATUS_LABELS[t.status]}</Badge>
                  </td>
                  <td className="px-4 py-3 text-center font-mono-num text-xs">
                    <strong>{t.totalSent}</strong> / <span className="text-emerald-700">{t.totalReceived}</span> /{' '}
                    <span className={t.totalDamaged > 0 ? 'text-rose-600 font-bold' : 'text-slate-400'}>{t.totalDamaged}</span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      {t.status === 'DRAFT' && (
                        <button onClick={() => dispatchMut.mutate(t.id)} className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1.5 text-xs font-semibold">
                          <Send className="h-3.5 w-3.5" /> Despachar
                        </button>
                      )}
                      {t.status === 'IN_TRANSIT' && (
                        <button onClick={() => void openReceive(t.id)} className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 text-xs font-semibold">
                          <CheckCircle2 className="h-3.5 w-3.5" /> Recibir
                        </button>
                      )}
                      {(t.status === 'DRAFT' || t.status === 'IN_TRANSIT') && (
                        <button onClick={() => cancelMut.mutate(t.id)} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 px-2.5 py-1.5 text-xs font-medium">
                          <XCircle className="h-3.5 w-3.5" /> Cancelar
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Transfer */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Nueva Transferencia" size="lg">
        <form onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sucursal Origen *</label>
              <select value={fromBranchId} onChange={(e) => { setFromBranchId(e.target.value); setDraftItems([]); }} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Sucursal Destino *</label>
              <select required value={toBranchId} onChange={(e) => setToBranchId(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
                <option value="">Selecciona destino</option>
                {branches.filter((b) => b.id !== fromBranchId).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">Artículos a transferir</span>
              <button
                type="button"
                onClick={() => {
                  const first = originStock?.items[0];
                  if (first) setDraftItems((p) => [...p, { variantId: first.variantId, sentQty: 1 }]);
                }}
                className="text-xs font-semibold text-indigo-600 hover:underline"
              >
                + Agregar línea
              </button>
            </div>
            {draftItems.map((row, idx) => (
              <div key={idx} className="grid grid-cols-12 gap-2 items-center">
                <select
                  value={row.variantId}
                  onChange={(e) => {
                    const next = [...draftItems];
                    next[idx] = { ...row, variantId: e.target.value };
                    setDraftItems(next);
                  }}
                  className="col-span-8 rounded-xl border border-slate-300 px-2.5 py-2 text-xs bg-white"
                >
                  {originStock?.items.map((it) => (
                    <option key={it.variantId} value={it.variantId}>
                      {it.sku} — {it.productName} ({it.quantity} disp.)
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={row.sentQty}
                  onChange={(e) => {
                    const next = [...draftItems];
                    next[idx] = { ...row, sentQty: Math.max(1, Number(e.target.value) || 1) };
                    setDraftItems(next);
                  }}
                  className="col-span-3 rounded-xl border border-slate-300 px-2.5 py-2 text-xs font-mono-num"
                />
                <button type="button" onClick={() => setDraftItems((p) => p.filter((_, i) => i !== idx))} className="col-span-1 p-1.5 text-rose-500">
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Notas / guía de transporte</label>
            <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>

          <button type="submit" disabled={draftItems.length === 0 || !toBranchId || createMut.isPending} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 text-white py-2.5 text-sm font-semibold">
            Crear Borrador
          </button>
        </form>
      </Modal>

      {/* Receive Transfer Modal */}
      <Modal
        open={Boolean(receiveTarget)}
        onClose={() => setReceiveTarget(null)}
        title={`Recibir ${receiveTarget?.transferNumber ?? ''}`}
        subtitle={`De ${receiveTarget?.fromBranchName} a ${receiveTarget?.toBranchName}`}
        size="lg"
      >
        {receiveTarget && (
          <form onSubmit={(e) => { e.preventDefault(); receiveMut.mutate(); }} className="space-y-4">
            <div className="space-y-2.5">
              {receiveTarget.items.map((it) => {
                const row = receiveRows[it.variantId] ?? { receivedQty: it.sentQty, damagedQty: 0, discrepancyNote: '' };
                return (
                  <div key={it.id} className="rounded-xl border border-slate-200 p-3 space-y-2">
                    <div className="flex justify-between text-sm">
                      <span className="font-semibold text-slate-900">{it.productName} ({it.sku})</span>
                      <span className="font-mono-num text-xs text-slate-500">Enviadas: <strong>{it.sentQty}</strong></span>
                    </div>
                    <div className="grid sm:grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Recibidas (buenas)</label>
                        <input
                          type="number"
                          min={0}
                          max={it.sentQty}
                          value={row.receivedQty}
                          onChange={(e) =>
                            setReceiveRows((p) => ({
                              ...p,
                              [it.variantId]: { ...row, receivedQty: Math.max(0, Number(e.target.value) || 0) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Dañadas / merma</label>
                        <input
                          type="number"
                          min={0}
                          max={it.sentQty}
                          value={row.damagedQty}
                          onChange={(e) =>
                            setReceiveRows((p) => ({
                              ...p,
                              [it.variantId]: { ...row, damagedQty: Math.max(0, Number(e.target.value) || 0) },
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-slate-600 mb-0.5">Nota discrepancia</label>
                        <input
                          value={row.discrepancyNote}
                          onChange={(e) =>
                            setReceiveRows((p) => ({
                              ...p,
                              [it.variantId]: { ...row, discrepancyNote: e.target.value },
                            }))
                          }
                          placeholder="Opcional"
                          className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
            <button type="submit" disabled={receiveMut.isPending} className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-semibold">
              Confirmar Recepción y Actualizar Stock
            </button>
          </form>
        )}
      </Modal>
    </div>
  );
}
