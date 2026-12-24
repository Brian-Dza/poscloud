import { formatCurrency, SALE_STATUS_LABELS, type SaleStatus } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { History, Plus, Search } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface CustomerRow {
  id: string;
  name: string;
  documentNumber: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  purchaseCount: number;
  totalSpent: number;
}

export function CustomersPage() {
  const { tenant } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [form, setForm] = useState({ name: '', documentNumber: '', email: '', phone: '', address: '' });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const fmt = (n: number) =>
    formatCurrency(n, tenant?.currencyCode ?? 'COP', tenant?.currencySymbol ?? '$');

  const { data } = useQuery({
    queryKey: ['customers'],
    queryFn: () => apiRequest<{ customers: CustomerRow[] }>('/api/customers'),
  });

  const { data: detail } = useQuery({
    queryKey: ['customer-detail', selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiRequest<{
        customer: CustomerRow;
        sales: Array<{ id: string; receiptNumber: string; branchName: string; status: SaleStatus; totalAmount: number; createdAt: string }>;
      }>(`/api/customers/${selectedId}`),
  });

  const createMut = useMutation({
    mutationFn: () => apiRequest('/api/customers', { method: 'POST', body: form }),
    onSuccess: () => {
      toast.success('Cliente creado.');
      setCreateOpen(false);
      setForm({ name: '', documentNumber: '', email: '', phone: '', address: '' });
      qc.invalidateQueries({ queryKey: ['customers'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const filtered = (data?.customers ?? []).filter(
    (c) =>
      !search.trim() ||
      c.name.toLowerCase().includes(search.toLowerCase()) ||
      (c.documentNumber ?? '').toLowerCase().includes(search.toLowerCase()) ||
      (c.phone ?? '').toLowerCase().includes(search.toLowerCase()),
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Directorio de Clientes</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Gestiona tus clientes e inspecciona su historial de compras por sucursal
          </p>
        </div>
        <div className="flex gap-2">
          <div className="relative">
            <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar cliente..." className="rounded-xl border border-slate-200 bg-white pl-9 pr-3 py-2 text-sm" />
          </div>
          <button onClick={() => setCreateOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm">
            <Plus className="h-4 w-4" /> Nuevo Cliente
          </button>
        </div>
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th className="text-left px-4 py-3">Cliente</th>
              <th className="text-left px-4 py-3">Documento</th>
              <th className="text-left px-4 py-3">Contacto</th>
              <th className="text-right px-4 py-3">Compras</th>
              <th className="text-right px-4 py-3">Total Gastado</th>
              <th className="text-right px-4 py-3">Historial</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((c) => (
              <tr key={c.id} className="hover:bg-slate-50">
                <td className="px-4 py-3 font-semibold text-slate-900">{c.name}</td>
                <td className="px-4 py-3 font-mono-num text-xs text-slate-600">{c.documentNumber ?? '—'}</td>
                <td className="px-4 py-3 text-xs text-slate-600">
                  <p>{c.email ?? '—'}</p>
                  <p>{c.phone ?? ''}</p>
                </td>
                <td className="px-4 py-3 text-right font-mono-num">{c.purchaseCount}</td>
                <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">{fmt(c.totalSpent)}</td>
                <td className="px-4 py-3 text-right">
                  <button onClick={() => setSelectedId(c.id)} className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium">
                    <History className="h-3.5 w-3.5" /> Ver
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Nuevo Cliente" size="sm">
        <form onSubmit={(e) => { e.preventDefault(); createMut.mutate(); }} className="space-y-3">
          <input required placeholder="Nombre completo *" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Documento / NIT" value={form.documentNumber} onChange={(e) => setForm({ ...form, documentNumber: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input type="email" placeholder="Correo" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Teléfono" value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Dirección" value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <button type="submit" className="w-full rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-semibold">Guardar Cliente</button>
        </form>
      </Modal>

      <Modal
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={detail?.customer.name ?? 'Historial de Cliente'}
        subtitle={`Total acumulado: ${fmt(detail?.customer.totalSpent ?? 0)} (${detail?.customer.purchaseCount ?? 0} compras)`}
        size="lg"
      >
        <div className="space-y-2">
          {(detail?.sales ?? []).length === 0 && (
            <p className="text-sm text-slate-500 text-center py-6">Sin compras registradas.</p>
          )}
          {detail?.sales.map((s) => (
            <div key={s.id} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between text-sm">
              <div>
                <p className="font-mono-num font-semibold text-slate-900">{s.receiptNumber}</p>
                <p className="text-xs text-slate-500">{s.branchName} · {new Date(s.createdAt).toLocaleString('es-CO')}</p>
              </div>
              <div className="flex items-center gap-3">
                <Badge tone={s.status === 'COMPLETED' ? 'emerald' : 'slate'}>{SALE_STATUS_LABELS[s.status]}</Badge>
                <span className="font-mono-num font-bold">{fmt(s.totalAmount)}</span>
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
