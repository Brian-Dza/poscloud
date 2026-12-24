import { Delete, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { Modal } from '../ui/Modal';

interface SupervisorPinModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  description: string;
  dark?: boolean;
  loading?: boolean;
  onConfirm: (pin: string) => void;
}

export function SupervisorPinModal({
  open,
  onClose,
  title = 'Autorización de Supervisor',
  description,
  dark = false,
  loading = false,
  onConfirm,
}: SupervisorPinModalProps) {
  const [pin, setPin] = useState('');

  const handleDigit = (d: string) => {
    setPin((prev) => (prev.length < 6 ? prev + d : prev));
  };

  const handleSubmit = () => {
    if (pin.length < 4) return;
    onConfirm(pin);
    setPin('');
  };

  const handleClose = () => {
    setPin('');
    onClose();
  };

  return (
    <Modal open={open} onClose={handleClose} title={title} size="sm" dark={dark}>
      <div className="space-y-4">
        <div
          className={`flex items-start gap-3 rounded-xl border p-3 text-sm ${
            dark
              ? 'bg-amber-950/40 border-amber-800/60 text-amber-200'
              : 'bg-amber-50 border-amber-200 text-amber-900'
          }`}
        >
          <ShieldAlert className="h-5 w-5 shrink-0 mt-0.5 text-amber-500" />
          <p>{description}</p>
        </div>

        <div>
          <label className="block text-xs font-medium mb-1.5 opacity-75">
            PIN de Gerente / Administrador (4 a 6 dígitos)
          </label>
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && pin.length >= 4) handleSubmit();
            }}
            placeholder="••••"
            className={`w-full text-center font-mono-num text-2xl tracking-[0.5em] rounded-xl border px-4 py-3 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
              dark
                ? 'bg-slate-800 border-slate-700 text-white'
                : 'bg-slate-50 border-slate-300 text-slate-900'
            }`}
          />
        </div>

        <div className="grid grid-cols-3 gap-2">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'DEL'].map(
            (key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  if (key === 'C') setPin('');
                  else if (key === 'DEL') setPin((p) => p.slice(0, -1));
                  else handleDigit(key);
                }}
                className={`h-12 rounded-xl font-semibold text-base transition-colors flex items-center justify-center ${
                  dark
                    ? 'bg-slate-800 hover:bg-slate-700 text-white'
                    : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                }`}
              >
                {key === 'DEL' ? <Delete className="h-5 w-5" /> : key}
              </button>
            ),
          )}
        </div>

        <div className="flex gap-2 pt-2">
          <button
            type="button"
            onClick={handleClose}
            className={`flex-1 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors ${
              dark
                ? 'border-slate-700 hover:bg-slate-800 text-slate-300'
                : 'border-slate-200 hover:bg-slate-50 text-slate-700'
            }`}
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={pin.length < 4 || loading}
            onClick={handleSubmit}
            className="flex-1 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white px-4 py-2.5 text-sm font-semibold transition-colors"
          >
            {loading ? 'Validando...' : 'Autorizar'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
