import { formatCurrency } from '@poscloud/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Building2,
  CheckCircle2,
  Edit3,
  PauseCircle,
  PlayCircle,
  Plus,
  Users,
} from 'lucide-react';
import React, { useState } from 'react';
import { Badge } from '../components/ui/Badge';
import { Modal } from '../components/ui/Modal';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface AdminTenantRow {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  planName: string;
  maxBranches: number;
  maxUsers: number;
  currencyCode: string;
  currencySymbol: string;
  branchCount: number;
  userCount: number;
  salesCount: number;
  totalRevenue: number;
  createdAt: string;
}

export function SuperAdminTenantsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const [createOpen, setCreateOpen] = useState(false);
  const [editTenant, setEditTenant] = useState<AdminTenantRow | null>(null);

  const [newForm, setNewForm] = useState({
    name: '',
    slug: '',
    planName: 'Inicial',
    maxBranches: 3,
    maxUsers: 10,
    currencyCode: 'COP',
    branchName: 'Sucursal Principal',
    adminName: '',
    adminEmail: '',
    adminPassword: '',
  });

  const [editForm, setEditForm] = useState({
    planName: '',
    maxBranches: 3,
    maxUsers: 10,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['admin-tenants'],
    queryFn: () =>
      apiRequest<{
        tenants: AdminTenantRow[];
        summary: {
          totalTenants: number;
          activeTenants: number;
          suspendedTenants: number;
          totalBranches: number;
          totalUsers: number;
        };
      }>('/api/admin/tenants'),
  });

  const createMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/admin/tenants', {
        method: 'POST',
        body: newForm,
      }),
    onSuccess: () => {
      toast.success('Empresa creada correctamente.');
      setCreateOpen(false);
      qc.invalidateQueries({ queryKey: ['admin-tenants'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) =>
      apiRequest(`/api/admin/tenants/${id}`, { method: 'PATCH', body }),
    onSuccess: () => {
      toast.success('Empresa actualizada.');
      setEditTenant(null);
      qc.invalidateQueries({ queryKey: ['admin-tenants'] });
    },
    onError: (err) => toast.error(err instanceof ApiError ? err.message : 'Error'),
  });

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Empresas (Tenants) SaaS</h1>
          <p className="text-sm text-slate-500 mt-0.5">
            Supervisa empresas activas, suspensiones y cuotas de sucursales/usuarios
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2.5 text-sm font-semibold shadow-sm"
        >
          <Plus className="h-4 w-4" />
          Nueva Empresa
        </button>
      </div>

      {/* Platform KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Empresas Totales', value: summary?.totalTenants ?? 0, icon: Building2, tone: 'text-indigo-600 bg-indigo-50' },
          { label: 'Activas', value: summary?.activeTenants ?? 0, icon: CheckCircle2, tone: 'text-emerald-600 bg-emerald-50' },
          { label: 'Sucursales Globales', value: summary?.totalBranches ?? 0, icon: Building2, tone: 'text-sky-600 bg-sky-50' },
          { label: 'Usuarios Activos', value: summary?.totalUsers ?? 0, icon: Users, tone: 'text-violet-600 bg-violet-50' },
        ].map((kpi) => {
          const Icon = kpi.icon;
          return (
            <div key={kpi.label} className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center gap-3.5 shadow-sm">
              <div className={`h-11 w-11 rounded-xl flex items-center justify-center ${kpi.tone}`}>
                <Icon className="h-5 w-5" />
              </div>
              <div>
                <p className="text-xs font-medium text-slate-500">{kpi.label}</p>
                <p className="text-2xl font-bold font-mono-num text-slate-900">{kpi.value}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* Tenants Table */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-slate-600 border-b border-slate-200 text-xs uppercase tracking-wider">
              <tr>
                <th className="text-left px-4 py-3 font-semibold">Empresa</th>
                <th className="text-left px-4 py-3 font-semibold">Estado</th>
                <th className="text-left px-4 py-3 font-semibold">Plan</th>
                <th className="text-center px-4 py-3 font-semibold">Sucursales</th>
                <th className="text-center px-4 py-3 font-semibold">Usuarios</th>
                <th className="text-right px-4 py-3 font-semibold">Ventas</th>
                <th className="text-right px-4 py-3 font-semibold">Ingresos</th>
                <th className="text-right px-4 py-3 font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                    Cargando empresas...
                  </td>
                </tr>
              )}
              {data?.tenants.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3.5">
                    <p className="font-semibold text-slate-900">{t.name}</p>
                    <p className="text-xs text-slate-500 font-mono-num">
                      {t.slug} · {t.currencyCode}
                    </p>
                  </td>
                  <td className="px-4 py-3.5">
                    <Badge tone={t.status === 'ACTIVE' ? 'emerald' : 'rose'}>
                      {t.status === 'ACTIVE' ? 'Activa' : 'Suspendida'}
                    </Badge>
                  </td>
                  <td className="px-4 py-3.5 text-slate-700">{t.planName}</td>
                  <td className="px-4 py-3.5 text-center font-mono-num">
                    <span className={t.branchCount >= t.maxBranches ? 'text-amber-600 font-semibold' : ''}>
                      {t.branchCount}
                    </span>{' '}
                    / {t.maxBranches}
                  </td>
                  <td className="px-4 py-3.5 text-center font-mono-num">
                    <span className={t.userCount >= t.maxUsers ? 'text-amber-600 font-semibold' : ''}>
                      {t.userCount}
                    </span>{' '}
                    / {t.maxUsers}
                  </td>
                  <td className="px-4 py-3.5 text-right font-mono-num">{t.salesCount}</td>
                  <td className="px-4 py-3.5 text-right font-mono-num font-semibold">
                    {formatCurrency(t.totalRevenue, t.currencyCode, t.currencySymbol)}
                  </td>
                  <td className="px-4 py-3.5 text-right">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        onClick={() => {
                          setEditTenant(t);
                          setEditForm({
                            planName: t.planName,
                            maxBranches: t.maxBranches,
                            maxUsers: t.maxUsers,
                          });
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 hover:bg-slate-100 px-2.5 py-1.5 text-xs font-medium text-slate-700"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Cuotas
                      </button>
                      <button
                        onClick={() =>
                          updateMutation.mutate({
                            id: t.id,
                            body: { status: t.status === 'ACTIVE' ? 'SUSPENDED' : 'ACTIVE' },
                          })
                        }
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium ${
                          t.status === 'ACTIVE'
                            ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                            : 'border-emerald-200 text-emerald-700 hover:bg-emerald-50'
                        }`}
                      >
                        {t.status === 'ACTIVE' ? (
                          <>
                            <PauseCircle className="h-3.5 w-3.5" />
                            Suspender
                          </>
                        ) : (
                          <>
                            <PlayCircle className="h-3.5 w-3.5" />
                            Activar
                          </>
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create Tenant Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Crear Nueva Empresa"
        size="lg"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            createMutation.mutate();
          }}
          className="grid sm:grid-cols-2 gap-3.5"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre *</label>
            <input required value={newForm.name} onChange={(e) => setNewForm({ ...newForm, name: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Slug único *</label>
            <input required value={newForm.slug} onChange={(e) => setNewForm({ ...newForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })} placeholder="mi-empresa" className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Plan</label>
            <input value={newForm.planName} onChange={(e) => setNewForm({ ...newForm, planName: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Moneda</label>
            <select value={newForm.currencyCode} onChange={(e) => setNewForm({ ...newForm, currencyCode: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white">
              <option value="COP">COP</option>
              <option value="USD">USD</option>
              <option value="MXN">MXN</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Máx. Sucursales</label>
            <input type="number" min={1} value={newForm.maxBranches} onChange={(e) => setNewForm({ ...newForm, maxBranches: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Máx. Usuarios</label>
            <input type="number" min={1} value={newForm.maxUsers} onChange={(e) => setNewForm({ ...newForm, maxUsers: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nombre Admin *</label>
            <input required value={newForm.adminName} onChange={(e) => setNewForm({ ...newForm, adminName: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Correo Admin *</label>
            <input type="email" required value={newForm.adminEmail} onChange={(e) => setNewForm({ ...newForm, adminEmail: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 mb-1">Contraseña Admin (mín. 10, mayús/minús/núm/símb) *</label>
            <input type="password" required minLength={10} autoComplete="new-password" value={newForm.adminPassword} onChange={(e) => setNewForm({ ...newForm, adminPassword: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-2 flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium">Cancelar</button>
            <button type="submit" disabled={createMutation.isPending} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 text-sm font-semibold">Crear Empresa</button>
          </div>
        </form>
      </Modal>

      {/* Edit Quotas Modal */}
      <Modal
        open={Boolean(editTenant)}
        onClose={() => setEditTenant(null)}
        title={`Editar Cuotas — ${editTenant?.name ?? ''}`}
        size="sm"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!editTenant) return;
            updateMutation.mutate({ id: editTenant.id, body: editForm });
          }}
          className="space-y-3.5"
        >
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Plan</label>
            <input value={editForm.planName} onChange={(e) => setEditForm({ ...editForm, planName: e.target.value })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Máximo de sucursales</label>
            <input type="number" min={1} value={editForm.maxBranches} onChange={(e) => setEditForm({ ...editForm, maxBranches: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Máximo de usuarios activos</label>
            <input type="number" min={1} value={editForm.maxUsers} onChange={(e) => setEditForm({ ...editForm, maxUsers: Number(e.target.value) })} className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm font-mono-num" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditTenant(null)} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium">Cancelar</button>
            <button type="submit" disabled={updateMutation.isPending} className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-5 py-2 text-sm font-semibold">Guardar</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
