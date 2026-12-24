import { formatCurrency, SALE_STATUS_LABELS, type SaleStatus } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Eye, RotateCcw, Search } from 'lucide-react';
import { useState } from 'react';
import { SupervisorPinModal } from '../components/pos/SupervisorPinModal';
import { ThermalReceiptModal, type ReceiptSale } from '../components/pos/ThermalReceipt';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface SaleListRow {
  id: string;
  receiptNumber: string;
  branchName: string;
  customerName: string | null;
  status: SaleStatus;
  discountAmount: number;
  taxAmount: number;
  totalAmount: number;
  cashierName: string;
  createdAt: string;
}

export function SalesHistoryPage() {
  const { tenant, user, activeBranchId } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [receiptSale, setReceiptSale] = useState<ReceiptSale | null>(null);
  const [voidTarget, setVoidTarget] = useState<ReceiptSale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [returnTarget, setReturnTarget] = useState<ReceiptSale | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [refundMethod, setRefundMethod] = useState<'CASH' | 'CARD' | 'TRANSFER'>('CASH');
  const [returnRows, setReturnRows] = useState<
    Record<string, { qty: number; disposition: 'RESTOCK' | 'DAMAGED' }>
  >({});
  const [pinAction, setPinAction] = useState<null | 'void' | 'return'>(null);

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data, isLoading } = useQuery({
    queryKey: ['sales', activeBranchId, statusFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (activeBranchId) p.set('branchId', activeBranchId);
      if (statusFilter) p.set('status', statusFilter);
      return apiRequest<{ sales: SaleListRow[] }>(`/api/sales?${p}`);
    },
  });

  const openSaleDetail = async (id: string, mode: 'receipt' | 'void' | 'return') => {
    try {
      const res = await apiRequest<{ sale: ReceiptSale }>(`/api/sales/${id}`);
      if (mode === 'receipt') setReceiptSale(res.sale);
      else if (mode === 'void') {
        setVoidReason('');
        setVoidTarget(res.sale);
      } else {
        setReturnReason('');
        setRefundMethod('CASH');
        const map: Record<string, { qty: number; disposition: 'RESTOCK' | 'DAMAGED' }> = {};
        for (const it of res.sale.items) {
          map[it.id] = { qty: 0, disposition: 'RESTOCK' };
        }
        setReturnRows(map);
        setReturnTarget(res.sale);
      }
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : 'Error cargando venta.');
    }
  };

  const voidMut = useMutation({
    mutationFn: (pin?: string) =>
      apiRequest(`/api/sales/${voidTarget!.id}/void`, {
        method: 'POST',
        body: { reason: voidReason, supervisorPin: pin },
      }),
    onSuccess: () => {
      toast.success('Venta anulada y stock restaurado.');
      setVoidTarget(null);
      setPinAction(null);
      qc.invalidateQueries({ queryKey: ['sales'] });
      qc.invalidateQueries({ queryKey: ['reports-overview'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const returnMut = useMutation({
    mutationFn: (pin?: string) => {
      const items = Object.entries(returnRows)
        .filter(([, v]) => v.qty > 0)
        .map(([saleItemId, v]) => ({
          saleItemId,
          quantity: v.qty,
          disposition: v.disposition,
        }));
      return apiRequest(`/api/sales/${returnTarget!.id}/returns`, {
        method: 'POST',
        idempotencyKey: crypto.randomUUID(),
        body: {
          reason: returnReason,
          refundMethod,
          supervisorPin: pin,
          items,
        },
      });
    },
    onSuccess: () => {
      toast.success('Devolución procesada correctamente.');
      setReturnTarget(null);
      setPinAction(null);
      qc.invalidateQueries({ queryKey: ['sales'] });
      qc.invalidateQueries({ queryKey: ['reports-overview'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const list = (data?.sales ?? []).filter(
    (s) =>
      !search.trim() ||
      s.receiptNumber.toLowerCase().includes(search.toLowerCase()) ||
      (s.customerName ?? '').toLowerCase().includes(search.toLowerCase()),
  );

  const toneFor = (st: SaleStatus) =>
    st === 'COMPLETED'
      ? 'emerald'
      : st === 'PARTIALLY_RETURNED'
        ? 'amber'
        : st === 'RETURNED'
          ? 'sky'
          : 'rose';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Ventas y Devoluciones</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Reimpresión de tickets 80mm, anulaciones y devoluciones parciales/totales
          </p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar ticket o cliente..."
              className="rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
          >
            <option value="">Todos los estados</option>
            <option value="COMPLETED">Completadas</option>
            <option value="PARTIALLY_RETURNED">Dev. Parcial</option>
            <option value="RETURNED">Devueltas</option>
            <option value="VOIDED">Anuladas</option>
          </select>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Ticket / Fecha</th>
                <th className="text-left px-4 py-3">Sucursal / Cajero</th>
                <th className="text-left px-4 py-3">Cliente</th>
                <th className="text-left px-4 py-3">Estado</th>
                <th className="text-right px-4 py-3">Total</th>
                <th className="text-right px-4 py-3">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-slate-500">
                    Cargando ventas...
                  </td>
                </tr>
              )}
              {list.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-mono-num font-semibold text-slate-900">{s.receiptNumber}</p>
                    <p className="text-xs text-slate-500">
                      {new Date(s.createdAt).toLocaleString('es-CO')}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-slate-800">{s.branchName}</p>
                    <p className="text-xs text-slate-500">{s.cashierName}</p>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{s.customerName ?? 'Consumidor Final'}</td>
                  <td className="px-4 py-3">
                    <Badge tone={toneFor(s.status)}>{SALE_STATUS_LABELS[s.status]}</Badge>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                    {fmt(s.totalAmount)}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex gap-1.5">
                      <button
                        onClick={() => void openSaleDetail(s.id, 'receipt')}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium"
                      >
                        <Eye className="h-3.5 w-3.5" />
                        Ticket
                      </button>
                      {(s.status === 'COMPLETED' || s.status === 'PARTIALLY_RETURNED') && (
                        <button
                          onClick={() => void openSaleDetail(s.id, 'return')}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-200 text-amber-800 hover:bg-amber-50 px-2.5 py-1.5 text-xs font-medium"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          Devolver
                        </button>
                      )}
                      {s.status === 'COMPLETED' && (
                        <button
                          onClick={() => void openSaleDetail(s.id, 'void')}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50 px-2.5 py-1.5 text-xs font-medium"
                        >
                          <Ban className="h-3.5 w-3.5" />
                          Anular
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

      {/* Receipt */}
      <ThermalReceiptModal
        sale={receiptSale}
        open={Boolean(receiptSale)}
        onClose={() => setReceiptSale(null)}
      />

      {/* Void modal */}
      <Modal
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title={`Anular Ticket ${voidTarget?.receiptNumber ?? ''}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (user?.role === 'CASHIER') setPinAction('void');
            else voidMut.mutate(undefined);
          }}
          className="space-y-4"
        >
          <p className="text-sm text-slate-600">
            Se reintegrará todo el inventario vendido y se registrará el reverso en caja si el turno sigue abierto.
          </p>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Motivo de anulación *</label>
            <textarea required minLength={3} rows={2} value={voidReason} onChange={(e) => setVoidReason(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <button type="submit" disabled={voidMut.isPending} className="w-full rounded-xl bg-rose-600 hover:bg-rose-700 text-white py-2.5 text-sm font-semibold">
            {user?.role === 'CASHIER' ? 'Continuar con PIN de Supervisor' : 'Confirmar Anulación'}
          </button>
        </form>
      </Modal>

      {/* Partial/Total Return modal */}
      <Modal
        open={Boolean(returnTarget)}
        onClose={() => setReturnTarget(null)}
        title={`Devolución — ${returnTarget?.receiptNumber ?? ''}`}
        subtitle="Elige por cada artículo si reingresa a inventario vendible o pasa a merma"
        size="lg"
      >
        {returnTarget && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const hasAny = Object.values(returnRows).some((v) => v.qty > 0);
              if (!hasAny) {
                toast.error('Selecciona al menos 1 unidad para devolver.');
                return;
              }
              if (user?.role === 'CASHIER') setPinAction('return');
              else returnMut.mutate(undefined);
            }}
            className="space-y-4"
          >
            <div className="space-y-2">
              {returnTarget.items.map((it) => {
                const max = it.quantity - it.returnedQty;
                const row = returnRows[it.id] ?? { qty: 0, disposition: 'RESTOCK' as const };
                return (
                  <div
                    key={it.id}
                    className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div>
                      <p className="font-semibold text-sm text-slate-900">{it.productNameSnapshot}</p>
                      <p className="text-xs text-slate-500 font-mono-num">
                        Vendidos: {it.quantity} · Ya devueltos: {it.returnedQty} · Disponible: {max}
                      </p>
                    </div>
                    {max > 0 ? (
                      <div className="flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          max={max}
                          value={row.qty}
                          onChange={(e) =>
                            setReturnRows((prev) => ({
                              ...prev,
                              [it.id]: {
                                ...row,
                                qty: Math.min(max, Math.max(0, Number(e.target.value) || 0)),
                              },
                            }))
                          }
                          className="w-20 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-mono-num text-center"
                        />
                        <select
                          value={row.disposition}
                          onChange={(e) =>
                            setReturnRows((prev) => ({
                              ...prev,
                              [it.id]: {
                                ...row,
                                disposition: e.target.value as 'RESTOCK' | 'DAMAGED',
                              },
                            }))
                          }
                          className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-medium bg-white"
                        >
                          <option value="RESTOCK">Reingreso a stock</option>
                          <option value="DAMAGED">Merma / Dañado</option>
                        </select>
                      </div>
                    ) : (
                      <Badge tone="slate">Agotado</Badge>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Método de reembolso</label>
                <select
                  value={refundMethod}
                  onChange={(e) => setRefundMethod(e.target.value as 'CASH' | 'CARD' | 'TRANSFER')}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                >
                  <option value="CASH">Efectivo</option>
                  <option value="CARD">Tarjeta</option>
                  <option value="TRANSFER">Transferencia</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Motivo *</label>
                <input required minLength={3} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
              </div>
            </div>

            <button type="submit" disabled={returnMut.isPending} className="w-full rounded-xl bg-amber-600 hover:bg-amber-700 text-white py-2.5 text-sm font-semibold">
              {user?.role === 'CASHIER' ? 'Autorizar con PIN de Supervisor' : 'Procesar Devolución'}
            </button>
          </form>
        )}
      </Modal>

      <SupervisorPinModal
        open={pinAction !== null}
        onClose={() => setPinAction(null)}
        description={
          pinAction === 'void'
            ? 'Un cajero requiere PIN de supervisor para anular una venta.'
            : 'Un cajero requiere PIN de supervisor para procesar una devolución.'
        }
        loading={voidMut.isPending || returnMut.isPending}
        onConfirm={(pin) => {
          if (pinAction === 'void') voidMut.mutate(pin);
          else if (pinAction === 'return') returnMut.mutate(pin);
        }}
      />
    </div>
  );
}
