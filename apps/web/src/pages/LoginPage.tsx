import { ArrowRight, Building2, ShieldCheck, ShoppingCart } from 'lucide-react';
import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { ApiError, apiRequest } from '../lib/api';

interface WorkspaceOption {
  slug: string;
  name: string;
  status: string;
}

export function LoginPage() {
  const { applySession } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [tenantSlugInput, setTenantSlugInput] = useState('');
  const [requireSlugField, setRequireSlugField] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceOption[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const doLogin = async (tenantSlug?: string) => {
    setSubmitting(true);
    try {
      const effectiveSlug = tenantSlug ?? (tenantSlugInput.trim() || undefined);
      const res = await apiRequest<Record<string, unknown>>('/api/auth/login', {
        method: 'POST',
        body: { email, password, tenantSlug: effectiveSlug },
      });

      if (res.requiresWorkspaceSelection) {
        setWorkspaces(res.workspaces as WorkspaceOption[]);
        toast.info('Selecciona la empresa a la que deseas ingresar.');
        return;
      }

      applySession(res as never);
      const user = res.user as { isSuperAdmin: boolean; role: string };
      if (user.isSuperAdmin) {
        navigate('/admin/tenants');
      } else if (user.role === 'CASHIER') {
        navigate('/pos');
      } else if (user.role === 'INVENTORY_CLERK') {
        navigate('/inventory');
      } else {
        navigate('/dashboard');
      }
    } catch (err) {
      if (err instanceof ApiError && err.code === 'TENANT_SLUG_REQUIRED') {
        setRequireSlugField(true);
      }
      toast.error(
        err instanceof ApiError ? err.message : 'No se pudo iniciar sesión.',
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void doLogin();
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-indigo-950 to-slate-900 flex items-center justify-center p-4">
      <div className="w-full max-w-5xl grid lg:grid-cols-12 gap-6 items-center">
        {/* Left brand panel */}
        <div className="lg:col-span-6 text-white space-y-6 px-2 lg:px-6">
          <div className="inline-flex items-center gap-3">
            <div className="h-12 w-12 rounded-2xl bg-indigo-500/20 border border-indigo-400/30 flex items-center justify-center">
              <ShoppingCart className="h-6 w-6 text-indigo-300" />
            </div>
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight">POSCloud</h1>
              <p className="text-indigo-200/80 text-sm">Plataforma SaaS Multi-sucursal</p>
            </div>
          </div>

          <h2 className="text-3xl lg:text-4xl font-bold leading-tight">
            Control total de inventario, cajas y ventas en tiempo real.
          </h2>
          <p className="text-slate-300 leading-relaxed text-sm lg:text-base">
            Catálogo centralizado con variantes y precios por sede, transferencias en
            tránsito con control de discrepancias, costeo promedio ponderado, IVA
            incluido, PIN de supervisor y ticket térmico 80mm.
          </p>

          <div className="rounded-2xl bg-white/5 border border-white/10 p-4 flex items-start gap-3">
            <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-slate-300 leading-relaxed">
              <p className="font-semibold text-white">Acceso aislado por empresa y sucursal</p>
              <p className="mt-1">
                Sesiones protegidas con cookies HttpOnly, rotación de tokens, auditoría de
                operaciones críticas y autorización mediante PIN de supervisor.
              </p>
            </div>
          </div>
        </div>

        {/* Right login card */}
        <div className="lg:col-span-6">
          <div className="bg-white rounded-3xl shadow-2xl border border-slate-200/60 p-7 lg:p-8 space-y-6">
            <div>
              <h3 className="text-2xl font-bold text-slate-900">Iniciar sesión</h3>
              <p className="text-sm text-slate-500 mt-1">
                Ingresa con tu cuenta de empresa o Super Admin
              </p>
            </div>

            {workspaces.length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-slate-700 font-medium">
                  Tu correo está asociado a varias empresas. Elige una:
                </p>
                {workspaces.map((ws) => (
                  <button
                    key={ws.slug}
                    onClick={() => void doLogin(ws.slug)}
                    className="w-full flex items-center justify-between rounded-xl border border-slate-200 hover:border-indigo-500 hover:bg-indigo-50/50 p-4 text-left transition-colors"
                  >
                    <div className="flex items-center gap-3">
                      <Building2 className="h-5 w-5 text-indigo-600" />
                      <div>
                        <p className="font-semibold text-slate-900">{ws.name}</p>
                        <p className="text-xs text-slate-500">{ws.slug}</p>
                      </div>
                    </div>
                    <ArrowRight className="h-4 w-4 text-slate-400" />
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setWorkspaces([])}
                  className="text-xs font-medium text-indigo-600 hover:underline"
                >
                  ← Usar otro correo
                </button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Correo electrónico
                  </label>
                  <input
                    type="email"
                    required
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="correo@tuempresa.com"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-1.5">
                    Contraseña
                  </label>
                  <input
                    type="password"
                    required
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
                {requireSlugField && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 mb-1.5">
                      Identificador de empresa (slug)
                    </label>
                    <input
                      type="text"
                      required
                      value={tenantSlugInput}
                      onChange={(e) => setTenantSlugInput(e.target.value.toLowerCase())}
                      placeholder="mi-empresa"
                      className="w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                )}
                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white py-3 text-sm font-semibold shadow-sm transition-colors"
                >
                  {submitting ? 'Ingresando...' : 'Entrar a POSCloud'}
                </button>
              </form>
            )}

            <div className="pt-4 border-t border-slate-100 text-center text-sm text-slate-600">
              ¿Aún no tienes cuenta para tu empresa?{' '}
              <Link
                to="/register"
                className="font-semibold text-indigo-600 hover:text-indigo-700 hover:underline"
              >
                Registrar empresa
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
