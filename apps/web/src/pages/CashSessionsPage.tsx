import { formatCurrency, PAYMENT_METHOD_LABELS } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownCircle, ArrowUpCircle, Lock, Unlock } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface RegisterRow {
  id: string;
  branchId: string;
  branchName: string;
  code: string;
  name: string;
  openSession: { id: string; openedByName: string; openingAmount: number; openedAt: string } | null;
}

interface SessionDetail {
  id: string;
  branchName: string;
  registerName: string;
  registerCode: string;
  openedByName: string;
  closedByName: string | null;
  status: 'OPEN' | 'CLOSED';
  openingAmount: number;
  expectedCash: number | null;
  countedCash: number | null;
  difference: number | null;
  closingNotes: string | null;
  openedAt: string;
  closedAt: string | null;
  summary?: {
    salesCount: number;
    totalSalesAmount: number;
    cashIn: number;
    cashOut: number;
    cashSales: number;
    cashRefunds: number;
    liveExpectedCash: number;
    paymentsByMethod: Record<string, number>;
  };
}

export function CashSessionsPage() {
  const { tenant, activeBranchId } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [openReg, setOpenReg] = useState<RegisterRow | null>(null);
  const [openingAmt, setOpeningAmt] = useState('0');
  const [movSessionId, setMovSessionId] = useState<string | null>(null);
  const [movForm, setMovForm] = useState({ type: 'CASH_IN' as 'CASH_IN' | 'CASH_OUT', amount: '', reason: '' });
  const [closeSession, setCloseSession] = useState<SessionDetail | null>(null);
  const [countedCash, setCountedCash] = useState('');
  const [closingNotes, setClosingNotes] = useState('');

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data: regsData } = useQuery({
    queryKey: ['cash-registers', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{ registers: RegisterRow[] }>(
        `/api/cash/registers?branchId=${activeBranchId}`,
      ),
  });

  const { data: activeData } = useQuery({
    queryKey: ['cash-active', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{ sessions: SessionDetail[] }>(
        `/api/cash/sessions/active?branchId=${activeBranchId}`,
      ),
  });

  const { data: historyData } = useQuery({
    queryKey: ['cash-history', activeBranchId],
    enabled: Boolean(activeBranchId),
    queryFn: () =>
      apiRequest<{ sessions: SessionDetail[] }>(
        `/api/cash/sessions?branchId=${activeBranchId}`,
      ),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['cash-registers'] });
    qc.invalidateQueries({ queryKey: ['cash-active'] });
    qc.invalidateQueries({ queryKey: ['cash-history'] });
    qc.invalidateQueries({ queryKey: ['active-cash-session'] });
  };

  const openMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/cash/sessions/open', {
        method: 'POST',
        body: {
          branchId: openReg!.branchId,
          registerId: openReg!.id,
          openingAmount: Number(openingAmt) || 0,
        },
      }),
    onSuccess: () => {
      toast.success('Turno abierto correctamente.');
      setOpenReg(null);
      setOpeningAmt('0');
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const movMut = useMutation({
    mutationFn: () =>
      apiRequest(`/api/cash/sessions/${movSessionId}/movements`, {
        method: 'POST',
        body: {
          type: movForm.type,
          amount: Number(movForm.amount),
          reason: movForm.reason,
        },
      }),
    onSuccess: () => {
      toast.success('Movimiento registrado.');
      setMovSessionId(null);
      setMovForm({ type: 'CASH_IN', amount: '', reason: '' });
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const closeMut = useMutation({
    mutationFn: () =>
      apiRequest<{ session: SessionDetail }>(`/api/cash/sessions/${closeSession!.id}/close`, {
        method: 'POST',
        body: { countedCash: Number(countedCash), closingNotes: closingNotes || undefined },
      }),
    onSuccess: (res) => {
      const diff = res.session.difference ?? 0;
      toast.success(`Turno cerrado (Corte Z). Diferencia: ${fmt(diff)}.`);
      setCloseSession(null);
      setCountedCash('');
      setClosingNotes('');
      refresh();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Turnos y Arqueo de Caja</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Controla aperturas, ingresos/egresos de efectivo y cierres Corte Z por sucursal
        </p>
      </div>

      {/* Registers */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {regsData?.registers.map((reg) => (
          <div
            key={reg.id}
            className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between gap-3"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-mono-num text-slate-500">{reg.code}</p>
                <p className="font-bold text-slate-900">{reg.name}</p>
              </div>
              <Badge tone={reg.openSession ? 'emerald' : 'slate'}>
                {reg.openSession ? 'Abierta' : 'Cerrada'}
              </Badge>
            </div>
            {reg.openSession ? (
              <p className="text-xs text-slate-600">
                Abierta por <strong>{reg.openSession.openedByName}</strong> · Base{' '}
                <span className="font-mono-num">{fmt(reg.openSession.openingAmount)}</span>
              </p>
            ) : (
              <button
                onClick={() => setOpenReg(reg)}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2 text-xs font-semibold"
              >
                <Unlock className="h-3.5 w-3.5" />
                Abrir Turno
              </button>
            )}
          </div>
        ))}
      </div>

      {/* Active Sessions Detail */}
      {activeData && activeData.sessions.length > 0 && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Turnos Activos</h2>
          {activeData.sessions.map((s) => (
            <div key={s.id} className="bg-white rounded-2xl border border-emerald-200 p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-slate-900">
                    {s.registerName} ({s.registerCode}) — {s.branchName}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Abierto por {s.openedByName} el {new Date(s.openedAt).toLocaleString('es-CO')}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => {
                      setMovSessionId(s.id);
                      setMovForm({ type: 'CASH_IN', amount: '', reason: '' });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 px-3 py-2 text-xs font-semibold"
                  >
                    <ArrowDownCircle className="h-4 w-4" />
                    Ingreso Efectivo
                  </button>
                  <button
                    onClick={() => {
                      setMovSessionId(s.id);
                      setMovForm({ type: 'CASH_OUT', amount: '', reason: '' });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 hover:bg-amber-100 text-amber-800 px-3 py-2 text-xs font-semibold"
                  >
                    <ArrowUpCircle className="h-4 w-4" />
                    Egreso Efectivo
                  </button>
                  <button
                    onClick={() => {
                      setCloseSession(s);
                      setCountedCash(String(s.summary?.liveExpectedCash ?? s.openingAmount));
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white px-3.5 py-2 text-xs font-semibold"
                  >
                    <Lock className="h-4 w-4" />
                    Cerrar Turno (Corte Z)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                {[
                  { label: 'Base inicial', val: s.openingAmount },
                  { label: 'Ventas efectivo', val: s.summary?.cashSales ?? 0 },
                  { label: 'Ingresos manuales', val: s.summary?.cashIn ?? 0 },
                  { label: 'Egresos manuales', val: -(s.summary?.cashOut ?? 0) },
                  { label: 'Devoluciones efec.', val: -(s.summary?.cashRefunds ?? 0) },
                  { label: 'Efectivo esperado', val: s.summary?.liveExpectedCash ?? 0, strong: true },
                ].map((c) => (
                  <div
                    key={c.label}
                    className={`rounded-xl p-3 border ${c.strong ? 'bg-indigo-50 border-indigo-200' : 'bg-slate-50 border-slate-100'}`}
                  >
                    <p className="text-slate-500">{c.label}</p>
                    <p className={`font-mono-num text-sm font-bold mt-0.5 ${c.strong ? 'text-indigo-700' : 'text-slate-900'}`}>
                      {fmt(c.val)}
                    </p>
                  </div>
                ))}
              </div>

              {s.summary && (
                <div className="flex flex-wrap gap-3 text-xs text-slate-600 pt-1">
                  <span>Ventas en turno: <strong>{s.summary.salesCount}</strong> ({fmt(s.summary.totalSalesAmount)})</span>
                  {Object.entries(s.summary.paymentsByMethod).map(([m, amt]) =>
                    amt > 0 ? (
                      <span key={m} className="font-mono-num">
                        {PAYMENT_METHOD_LABELS[m as keyof typeof PAYMENT_METHOD_LABELS]}: <strong>{fmt(amt)}</strong>
                      </span>
                    ) : null,
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* History */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100">
          <h2 className="text-base font-bold text-slate-900">Historial de Turnos</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left px-4 py-3">Caja / Responsable</th>
                <th className="text-left px-4 py-3">Estado</th>
                <th className="text-right px-4 py-3">Apertura</th>
                <th className="text-right px-4 py-3">Esperado</th>
                <th className="text-right px-4 py-3">Contado</th>
                <th className="text-right px-4 py-3">Diferencia</th>
                <th className="text-right px-4 py-3">Cierre</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {historyData?.sessions.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900">{s.registerCode} · {s.openedByName}</p>
                    <p className="text-xs text-slate-500">{new Date(s.openedAt).toLocaleString('es-CO')}</p>
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={s.status === 'OPEN' ? 'emerald' : 'slate'}>
                      {s.status === 'OPEN' ? 'Abierto' : 'Cerrado'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num">{fmt(s.openingAmount)}</td>
                  <td className="px-4 py-3 text-right font-mono-num">{s.expectedCash != null ? fmt(s.expectedCash) : '—'}</td>
                  <td className="px-4 py-3 text-right font-mono-num">{s.countedCash != null ? fmt(s.countedCash) : '—'}</td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold">
                    {s.difference != null ? (
                      <span className={s.difference === 0 ? 'text-emerald-600' : s.difference < 0 ? 'text-rose-600' : 'text-amber-600'}>
                        {fmt(s.difference)}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="px-4 py-3 text-right text-xs text-slate-500">
                    {s.closedAt ? new Date(s.closedAt).toLocaleString('es-CO') : 'En curso'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Open Register Modal */}
      <Modal open={Boolean(openReg)} onClose={() => setOpenReg(null)} title={`Abrir ${openReg?.name ?? ''}`} size="sm">
        <form onSubmit={(e) => { e.preventDefault(); openMut.mutate(); }} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Base inicial en efectivo</label>
            <input type="number" min="0" step="any" required value={openingAmt} onChange={(e) => setOpeningAmt(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono-num" />
          </div>
          <button type="submit" disabled={openMut.isPending} className="w-full rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white py-2.5 text-sm font-semibold">Confirmar Apertura</button>
        </form>
      </Modal>

      {/* Cash Movement Modal */}
      <Modal open={Boolean(movSessionId)} onClose={() => setMovSessionId(null)} title={movForm.type === 'CASH_IN' ? 'Registrar Ingreso de Efectivo' : 'Registrar Egreso de Efectivo'} size="sm">
        <form onSubmit={(e) => { e.preventDefault(); movMut.mutate(); }} className="space-y-3.5">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Monto</label>
            <input type="number" min="0.01" step="any" required value={movForm.amount} onChange={(e) => setMovForm({ ...movForm, amount: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Motivo *</label>
            <input required minLength={3} value={movForm.reason} onChange={(e) => setMovForm({ ...movForm, reason: e.target.value })} placeholder="Ej. Pago de domicilio, cambio adicional..." className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm" />
          </div>
          <button type="submit" disabled={movMut.isPending} className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white py-2.5 text-sm font-semibold">Guardar Movimiento</button>
        </form>
      </Modal>

      {/* Close Shift (Corte Z) Modal */}
      <Modal open={Boolean(closeSession)} onClose={() => setCloseSession(null)} title="Cerrar Turno — Corte Z" size="sm">
        {closeSession && (
          <form onSubmit={(e) => { e.preventDefault(); closeMut.mutate(); }} className="space-y-4">
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 flex justify-between text-sm">
              <span className="text-slate-600">Efectivo esperado en sistema:</span>
              <span className="font-mono-num font-bold">{fmt(closeSession.summary?.liveExpectedCash ?? 0)}</span>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Efectivo real contado *</label>
              <input type="number" min="0" step="any" required value={countedCash} onChange={(e) => setCountedCash(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2.5 text-base font-mono-num font-bold" />
              <p className="text-xs mt-1 font-mono-num">
                Diferencia:{' '}
                <strong className={(Number(countedCash) - (closeSession.summary?.liveExpectedCash ?? 0)) === 0 ? 'text-emerald-600' : 'text-rose-600'}>
                  {fmt((Number(countedCash) || 0) - (closeSession.summary?.liveExpectedCash ?? 0))}
                </strong>
              </p>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Observaciones</label>
              <textarea rows={2} value={closingNotes} onChange={(e) => setClosingNotes(e.target.value)} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" disabled={closeMut.isPending} className="w-full rounded-xl bg-slate-900 hover:bg-slate-800 text-white py-2.5 text-sm font-bold">Ejecutar Corte Z y Cerrar</button>
          </form>
        )}
      </Modal>
    </div>
  );
}
