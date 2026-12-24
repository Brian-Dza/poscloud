import {
  formatCurrency,
  fromCents,
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  toCents,
  type PaymentMethod,
} from '@poscloud/shared';
import { Banknote, CreditCard, Plus, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { Modal } from '../ui/Modal';

interface PaymentRow {
  method: PaymentMethod;
  amount: string;
  reference: string;
}

interface CheckoutModalProps {
  open: boolean;
  onClose: () => void;
  totalCents: number;
  effectiveDiscountPct: number;
  dark: boolean;
  submitting: boolean;
  onConfirm: (payments: Array<{ method: PaymentMethod; amount: number; reference?: string }>) => void;
}

export function CheckoutModal({
  open,
  onClose,
  totalCents,
  effectiveDiscountPct,
  dark,
  submitting,
  onConfirm,
}: CheckoutModalProps) {
  const { tenant, user } = useAuth();
  const [rows, setRows] = useState<PaymentRow[]>([]);

  useEffect(() => {
    if (open) {
      setRows([
        {
          method: 'CASH',
          amount: String(fromCents(totalCents)),
          reference: '',
        },
      ]);
    }
  }, [open, totalCents]);

  const fmt = (cents: number) =>
    formatCurrency(fromCents(cents), tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const paidCents = rows.reduce((s, r) => s + Math.max(0, toCents(r.amount)), 0);
  const nonCashCents = rows
    .filter((r) => r.method !== 'CASH')
    .reduce((s, r) => s + Math.max(0, toCents(r.amount)), 0);
  const diffCents = paidCents - totalCents;
  const remainingCents = Math.max(0, totalCents - paidCents);
  const changeCents = Math.max(0, diffCents);
  const invalidNonCash = nonCashCents > totalCents;
  const canSubmit = !submitting && rows.length > 0 && paidCents >= totalCents && !invalidNonCash;

  const maxDisc = Number(tenant?.cashierMaxDiscountPct ?? 5);
  const needsSupervisorPin =
    user?.role === 'CASHIER' && effectiveDiscountPct > maxDisc;

  const quickBills =
    tenant?.currencyCode === 'USD'
      ? [10, 20, 50, 100, 200]
      : [10000, 20000, 50000, 100000, 200000];

  const applyQuickCash = (amount: number) => {
    const others = rows.filter((r) => r.method !== 'CASH');
    setRows([
      ...others,
      { method: 'CASH', amount: String(amount), reference: '' },
    ]);
  };

  const addPaymentRow = () => {
    setRows((prev) => [
      ...prev,
      {
        method: prev.some((r) => r.method === 'CASH') ? 'CARD' : 'CASH',
        amount: String(fromCents(remainingCents)),
        reference: '',
      },
    ]);
  };

  const handleConfirm = () => {
    if (!canSubmit) return;
    const valid = rows
      .filter((r) => toCents(r.amount) > 0)
      .map((r) => ({
        method: r.method,
        amount: fromCents(toCents(r.amount)),
        reference: r.reference.trim() || undefined,
      }));
    onConfirm(valid);
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cobrar Venta"
      subtitle="Soporta pagos mixtos (efectivo + tarjeta / transferencia)"
      size="md"
      dark={dark}
    >
      <div className="space-y-4">
        <div
          className={`rounded-2xl p-4 flex items-center justify-between border ${
            dark
              ? 'bg-slate-800/80 border-slate-700'
              : 'bg-indigo-50/70 border-indigo-100'
          }`}
        >
          <span className="text-sm font-medium opacity-80">Total a pagar (IVA incluido)</span>
          <span className="font-mono-num text-3xl font-extrabold text-indigo-500">
            {fmt(totalCents)}
          </span>
        </div>

        {needsSupervisorPin && (
          <div className="rounded-xl border border-amber-300 bg-amber-50 text-amber-900 px-3.5 py-2.5 text-xs font-medium">
            El descuento aplicado ({effectiveDiscountPct.toFixed(1)}%) supera el límite de cajero ({maxDisc}%). Al confirmar se pedirá el <strong>PIN de supervisor</strong>.
          </div>
        )}

        <div className="space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider opacity-65">
              Métodos de Pago
            </span>
            <button
              type="button"
              onClick={addPaymentRow}
              className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-500 hover:text-indigo-400"
            >
              <Plus className="h-3.5 w-3.5" />
              Dividir pago
            </button>
          </div>

          {rows.map((row, idx) => (
            <div key={idx} className="grid grid-cols-12 gap-2 items-center">
              <select
                value={row.method}
                onChange={(e) => {
                  const next = [...rows];
                  next[idx] = { ...row, method: e.target.value as PaymentMethod };
                  setRows(next);
                }}
                className={`col-span-4 rounded-xl border px-3 py-2.5 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  dark
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {PAYMENT_METHOD_LABELS[m]}
                  </option>
                ))}
              </select>

              <input
                type="number"
                min="0"
                step="any"
                value={row.amount}
                onChange={(e) => {
                  const next = [...rows];
                  next[idx] = { ...row, amount: e.target.value };
                  setRows(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && canSubmit) handleConfirm();
                }}
                placeholder="Monto"
                className={`col-span-4 rounded-xl border px-3 py-2.5 text-sm font-mono-num font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  dark
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              />

              <input
                type="text"
                value={row.reference}
                onChange={(e) => {
                  const next = [...rows];
                  next[idx] = { ...row, reference: e.target.value };
                  setRows(next);
                }}
                placeholder="Ref. opc."
                className={`col-span-3 rounded-xl border px-2.5 py-2.5 text-xs focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
                  dark
                    ? 'bg-slate-800 border-slate-700 text-white'
                    : 'bg-white border-slate-300 text-slate-900'
                }`}
              />

              <button
                type="button"
                disabled={rows.length === 1}
                onClick={() => setRows((prev) => prev.filter((_, i) => i !== idx))}
                className="col-span-1 flex items-center justify-center p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 disabled:opacity-30"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>

        {/* Quick cash denominations */}
        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs opacity-65">
            <Banknote className="h-3.5 w-3.5" />
            <span>Atajos en efectivo</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => applyQuickCash(fromCents(totalCents))}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                dark
                  ? 'border-slate-700 bg-slate-800 hover:bg-slate-700 text-emerald-400'
                  : 'border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800'
              }`}
            >
              Exacto
            </button>
            {quickBills.map((bill) => (
              <button
                key={bill}
                type="button"
                onClick={() => applyQuickCash(bill)}
                className={`rounded-lg border px-2.5 py-1.5 text-xs font-mono-num font-medium transition-colors ${
                  dark
                    ? 'border-slate-700 bg-slate-800 hover:bg-slate-700'
                    : 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                }`}
              >
                {fmt(toCents(bill))}
              </button>
            ))}
          </div>
        </div>

        {invalidNonCash && (
          <p className="text-xs text-rose-500 font-medium">
            Los pagos con tarjeta/transferencia no pueden exceder el total de la venta.
          </p>
        )}

        <div
          className={`rounded-xl border p-3.5 flex items-center justify-between text-sm ${
            remainingCents > 0
              ? dark
                ? 'bg-rose-950/30 border-rose-800 text-rose-300'
                : 'bg-rose-50 border-rose-200 text-rose-800'
              : dark
                ? 'bg-emerald-950/30 border-emerald-800 text-emerald-300'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
          }`}
        >
          <span className="font-medium">
            {remainingCents > 0 ? 'Falta por pagar' : 'Cambio a devolver'}
          </span>
          <span className="font-mono-num text-xl font-bold">
            {remainingCents > 0 ? fmt(remainingCents) : fmt(changeCents)}
          </span>
        </div>

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 rounded-xl border px-4 py-3 text-sm font-semibold transition-colors ${
              dark
                ? 'border-slate-700 hover:bg-slate-800 text-slate-300'
                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
            }`}
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={handleConfirm}
            className="flex-[2] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white px-4 py-3 text-sm font-bold shadow-sm transition-colors"
          >
            <CreditCard className="h-4.5 w-4.5" />
            {submitting
              ? 'Procesando cobro...'
              : needsSupervisorPin
                ? 'Continuar con PIN'
                : 'Confirmar y Emitir Ticket'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
