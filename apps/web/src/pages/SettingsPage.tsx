import { ROLE_LABELS, TENANT_ROLES, type TenantRole } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, KeyRound, Plus, Settings2, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

export function SettingsPage() {
  const { user, refreshProfile, hasRole } = useAuth();
  const toast = useToast();
  const qc = useQueryClient();
  const isAdmin = hasRole('TENANT_ADMIN');

  const [tab, setTab] = useState<'company' | 'branches' | 'users'>('company');

  const { data: settingsData } = useQuery({
    queryKey: ['tenant-settings'],
    queryFn: () =>
      apiRequest<{
        tenant: Record<string, unknown>;
        usage: { branchCount: number; maxBranches: number; userCount: number; maxUsers: number };
      }>('/api/tenant/settings'),
  });

  const { data: branchesData } = useQuery({
    queryKey: ['settings-branches'],
    queryFn: () =>
      apiRequest<{
        branches: Array<{
          id: string;
          code: string;
          name: string;
          address: string | null;
          allowNegativeStock: boolean;
          registers: Array<{ id: string; code: string; name: string }>;
        }>;
      }>('/api/branches?all=true'),
  });

  const { data: usersData } = useQuery({
    queryKey: ['settings-users'],
    queryFn: () =>
      apiRequest<{
        users: Array<{
          id: string;
          name: string;
          email: string;
          role: TenantRole;
          isActive: boolean;
          hasSupervisorPin: boolean;
          branchIds: string[];
        }>;
      }>('/api/users'),
  });

  const [compForm, setCompForm] = useState({
    name: '',
    taxId: '',
    currencyCode: 'COP',
    currencySymbol: '$',
    defaultTaxRate: '19',
    cashierMaxDiscountPct: '5',
    receiptHeader: '',
    receiptFooter: '',
  });

  useEffect(() => {
    const t = settingsData?.tenant;
    if (!t) return;
    setCompForm({
      name: String(t.name ?? ''),
      taxId: String(t.taxId ?? ''),
      currencyCode: String(t.currencyCode ?? 'COP'),
      currencySymbol: String(t.currencySymbol ?? '$'),
      defaultTaxRate: String(t.defaultTaxRate ?? '19'),
      cashierMaxDiscountPct: String(t.cashierMaxDiscountPct ?? '5'),
      receiptHeader: String(t.receiptHeader ?? ''),
      receiptFooter: String(t.receiptFooter ?? ''),
    });
  }, [settingsData]);

  const [branchOpen, setBranchOpen] = useState(false);
  const [branchForm, setBranchForm] = useState({ code: '', name: '', address: '', allowNegativeStock: false });
  const [userOpen, setUserOpen] = useState(false);
  const [userForm, setUserForm] = useState({
    name: '',
    email: '',
    password: '',
    role: 'CASHIER' as TenantRole,
    supervisorPin: '',
    branchIds: [] as string[],
  });

  const saveCompanyMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/tenant/settings', {
        method: 'PATCH',
        body: {
          ...compForm,
          defaultTaxRate: Number(compForm.defaultTaxRate),
          cashierMaxDiscountPct: Number(compForm.cashierMaxDiscountPct),
        },
      }),
    onSuccess: () => {
      toast.success('Configuración de empresa guardada.');
      qc.invalidateQueries({ queryKey: ['tenant-settings'] });
      void refreshProfile();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const toggleNegMut = useMutation({
    mutationFn: ({ id, allowNegativeStock }: { id: string; allowNegativeStock: boolean }) =>
      apiRequest(`/api/branches/${id}`, { method: 'PATCH', body: { allowNegativeStock } }),
    onSuccess: () => {
      toast.success('Política de stock negativo actualizada.');
      qc.invalidateQueries({ queryKey: ['settings-branches'] });
      void refreshProfile();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const createBranchMut = useMutation({
    mutationFn: () => apiRequest('/api/branches', { method: 'POST', body: branchForm }),
    onSuccess: () => {
      toast.success('Sucursal creada.');
      setBranchOpen(false);
      setBranchForm({ code: '', name: '', address: '', allowNegativeStock: false });
      qc.invalidateQueries({ queryKey: ['settings-branches'] });
      qc.invalidateQueries({ queryKey: ['tenant-settings'] });
      void refreshProfile();
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const createUserMut = useMutation({
    mutationFn: () =>
      apiRequest('/api/users', {
        method: 'POST',
        body: {
          ...userForm,
          supervisorPin: userForm.supervisorPin || null,
        },
      }),
    onSuccess: () => {
      toast.success('Usuario creado.');
      setUserOpen(false);
      setUserForm({ name: '', email: '', password: '', role: 'CASHIER', supervisorPin: '', branchIds: [] });
      qc.invalidateQueries({ queryKey: ['settings-users'] });
      qc.invalidateQueries({ queryKey: ['tenant-settings'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const usage = settingsData?.usage;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Configuración</h1>
        <p className="text-sm text-slate-500 mt-0.5">
          Ajustes fiscales, ticket térmico 80mm, sucursales, stock negativo y usuarios/PIN
        </p>
      </div>

      <div className="inline-flex rounded-xl bg-white border border-slate-200 p-1">
        <button onClick={() => setTab('company')} className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === 'company' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>
          <Settings2 className="h-4 w-4" /> Empresa y Ticket
        </button>
        <button onClick={() => setTab('branches')} className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === 'branches' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>
          <Building2 className="h-4 w-4" /> Sucursales ({usage?.branchCount ?? 0}/{usage?.maxBranches ?? 0})
        </button>
        <button onClick={() => setTab('users')} className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg text-sm font-semibold ${tab === 'users' ? 'bg-indigo-600 text-white' : 'text-slate-600'}`}>
          <Users className="h-4 w-4" /> Usuarios ({usage?.userCount ?? 0}/{usage?.maxUsers ?? 0})
        </button>
      </div>

      {tab === 'company' && (
        <form onSubmit={(e) => { e.preventDefault(); saveCompanyMut.mutate(); }} className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm max-w-3xl space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre empresa</label>
              <input disabled={!isAdmin} value={compForm.name} onChange={(e) => setCompForm({ ...compForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">NIT / ID Fiscal</label>
              <input disabled={!isAdmin} value={compForm.taxId} onChange={(e) => setCompForm({ ...compForm, taxId: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Código Moneda</label>
              <input disabled={!isAdmin} value={compForm.currencyCode} onChange={(e) => setCompForm({ ...compForm, currencyCode: e.target.value.toUpperCase() })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">IVA % por defecto (incluido)</label>
              <input disabled={!isAdmin} type="number" min="0" max="50" step="0.01" value={compForm.defaultTaxRate} onChange={(e) => setCompForm({ ...compForm, defaultTaxRate: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num disabled:bg-slate-50" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Límite descuento cajero sin PIN (%)</label>
              <input disabled={!isAdmin} type="number" min="0" max="100" step="0.1" value={compForm.cashierMaxDiscountPct} onChange={(e) => setCompForm({ ...compForm, cashierMaxDiscountPct: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num disabled:bg-slate-50" />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Cabecera de ticket térmico 80mm</label>
            <textarea disabled={!isAdmin} rows={2} value={compForm.receiptHeader} onChange={(e) => setCompForm({ ...compForm, receiptHeader: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Pie de ticket térmico 80mm</label>
            <textarea disabled={!isAdmin} rows={2} value={compForm.receiptFooter} onChange={(e) => setCompForm({ ...compForm, receiptFooter: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm disabled:bg-slate-50" />
          </div>
          {isAdmin && (
            <button type="submit" disabled={saveCompanyMut.isPending} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2.5 text-sm font-semibold">
              Guardar Cambios
            </button>
          )}
        </form>
      )}

      {tab === 'branches' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="flex justify-end">
              <button onClick={() => setBranchOpen(true)} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 text-white px-4 py-2 text-sm font-semibold">
                <Plus className="h-4 w-4" /> Nueva Sucursal
              </button>
            </div>
          )}
          <div className="grid sm:grid-cols-2 gap-4">
            {branchesData?.branches.map((b) => (
              <div key={b.id} className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-mono-num text-slate-500">{b.code}</p>
                    <h3 className="font-bold text-slate-900">{b.name}</h3>
                    <p className="text-xs text-slate-500">{b.address ?? 'Sin dirección'}</p>
                  </div>
                  <Badge tone="indigo">{b.registers.length} caja(s)</Badge>
                </div>
                <label className="flex items-center justify-between gap-3 rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs font-medium text-slate-700 cursor-pointer">
                  <span>Permitir vender con stock negativo</span>
                  <input
                    type="checkbox"
                    disabled={!isAdmin}
                    checked={b.allowNegativeStock}
                    onChange={(e) => toggleNegMut.mutate({ id: b.id, allowNegativeStock: e.target.checked })}
                    className="h-4 w-4 accent-indigo-600"
                  />
                </label>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-4">
          {isAdmin && (
            <div className="flex justify-end">
              <button onClick={() => { setUserForm({ name: '', email: '', password: '', role: 'CASHIER', supervisorPin: '', branchIds: branchesData?.branches.map((b) => b.id).slice(0, 1) ?? [] }); setUserOpen(true); }} className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 text-white px-4 py-2 text-sm font-semibold">
                <Plus className="h-4 w-4" /> Nuevo Usuario
              </button>
            </div>
          )}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="text-left px-4 py-3">Usuario</th>
                  <th className="text-left px-4 py-3">Rol</th>
                  <th className="text-center px-4 py-3">PIN Supervisor</th>
                  <th className="text-center px-4 py-3">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {usersData?.users.map((u) => (
                  <tr key={u.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-slate-900">{u.name} {u.id === user?.id && <span className="text-xs text-indigo-600">(tú)</span>}</p>
                      <p className="text-xs text-slate-500">{u.email}</p>
                    </td>
                    <td className="px-4 py-3"><Badge tone="indigo">{ROLE_LABELS[u.role]}</Badge></td>
                    <td className="px-4 py-3 text-center">
                      {u.hasSupervisorPin ? (
                        <Badge tone="emerald"><KeyRound className="h-3 w-3" /> Configurado</Badge>
                      ) : <span className="text-xs text-slate-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-center"><Badge tone={u.isActive ? 'emerald' : 'rose'}>{u.isActive ? 'Activo' : 'Inactivo'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal open={branchOpen} onClose={() => setBranchOpen(false)} title="Nueva Sucursal" size="sm">
        <form onSubmit={(e) => { e.preventDefault(); createBranchMut.mutate(); }} className="space-y-3">
          <input required placeholder="Código (ej. CAL-01) *" value={branchForm.code} onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value.toUpperCase() })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          <input required placeholder="Nombre sucursal *" value={branchForm.name} onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input placeholder="Dirección" value={branchForm.address} onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
            <input type="checkbox" checked={branchForm.allowNegativeStock} onChange={(e) => setBranchForm({ ...branchForm, allowNegativeStock: e.target.checked })} />
            Permitir stock negativo en esta sucursal
          </label>
          <button type="submit" className="w-full rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-semibold">Crear Sucursal</button>
        </form>
      </Modal>

      <Modal open={userOpen} onClose={() => setUserOpen(false)} title="Nuevo Usuario" size="sm">
        <form onSubmit={(e) => { e.preventDefault(); createUserMut.mutate(); }} className="space-y-3">
          <input required placeholder="Nombre completo *" value={userForm.name} onChange={(e) => setUserForm({ ...userForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input type="email" required placeholder="Correo *" value={userForm.email} onChange={(e) => setUserForm({ ...userForm, email: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <input type="password" required minLength={10} autoComplete="new-password" placeholder="Contraseña (mín. 10, mayús/minús/núm/símb) *" value={userForm.password} onChange={(e) => setUserForm({ ...userForm, password: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          <select value={userForm.role} onChange={(e) => setUserForm({ ...userForm, role: e.target.value as TenantRole })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
            {TENANT_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABELS[r]}</option>)}
          </select>
          {(userForm.role === 'TENANT_ADMIN' || userForm.role === 'BRANCH_MANAGER') && (
            <input type="password" inputMode="numeric" autoComplete="off" placeholder="PIN supervisor (4-6 dígitos)" maxLength={6} value={userForm.supervisorPin} onChange={(e) => setUserForm({ ...userForm, supervisorPin: e.target.value.replace(/\D/g, '') })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          )}
          <div className="space-y-1">
            <p className="text-xs font-semibold text-slate-700">Sucursales asignadas:</p>
            {branchesData?.branches.map((b) => (
              <label key={b.id} className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={userForm.branchIds.includes(b.id)}
                  onChange={(e) => {
                    setUserForm((p) => ({
                      ...p,
                      branchIds: e.target.checked
                        ? [...p.branchIds, b.id]
                        : p.branchIds.filter((id) => id !== b.id),
                    }));
                  }}
                />
                {b.name}
              </label>
            ))}
          </div>
          <button type="submit" className="w-full rounded-xl bg-indigo-600 text-white py-2.5 text-sm font-semibold">Crear Usuario</button>
        </form>
      </Modal>
    </div>
  );
}
