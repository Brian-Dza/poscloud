import { ROLE_LABELS, type Role } from '@poscloud/shared';
import {
  ArrowLeftRight,
  BarChart3,
  Building2,
  CreditCard,
  LogOut,
  Menu,
  Package,
  Receipt,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Truck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import React, { useState } from 'react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  roles?: Role[];
  superAdminOnly?: boolean;
}

const TENANT_NAV: NavItem[] = [
  {
    to: '/dashboard',
    label: 'Dashboard',
    icon: BarChart3,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER'],
  },
  {
    to: '/pos',
    label: 'Terminal POS',
    icon: ShoppingCart,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'],
  },
  {
    to: '/cash',
    label: 'Turnos de Caja',
    icon: CreditCard,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'],
  },
  {
    to: '/sales',
    label: 'Ventas y Devoluciones',
    icon: Receipt,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'],
  },
  { to: '/catalog', label: 'Catálogo', icon: Package },
  { to: '/inventory', label: 'Inventario y Kardex', icon: Warehouse },
  {
    to: '/transfers',
    label: 'Transferencias',
    icon: ArrowLeftRight,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'],
  },
  {
    to: '/purchases',
    label: 'Proveedores y Compras',
    icon: Truck,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK'],
  },
  {
    to: '/customers',
    label: 'Clientes',
    icon: Users,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'],
  },
  {
    to: '/settings',
    label: 'Configuración',
    icon: Settings,
    roles: ['TENANT_ADMIN', 'BRANCH_MANAGER'],
  },
];

export function AppLayout() {
  const { user, tenant, branches, activeBranchId, setActiveBranchId, logout } =
    useAuth();
  const navigate = useNavigate();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navItems: NavItem[] = user?.isSuperAdmin
    ? [{ to: '/admin/tenants', label: 'Empresas SaaS', icon: ShieldCheck, superAdminOnly: true }]
    : TENANT_NAV.filter((item) => !item.roles || (user && item.roles.includes(user.role)));

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white border-r border-slate-200 w-64">
      <div className="h-16 px-5 flex items-center justify-between border-b border-slate-100">
        <Link to={user?.isSuperAdmin ? '/admin/tenants' : '/dashboard'} className="flex items-center gap-2.5">
          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-600 flex items-center justify-center shadow-sm">
            <ShoppingCart className="h-5 w-5 text-white" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 leading-none tracking-tight">POSCloud</p>
            <p className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[140px]">
              {user?.isSuperAdmin ? 'Panel Plataforma' : (tenant?.name ?? '')}
            </p>
          </div>
        </Link>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-500 hover:bg-slate-100"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              onClick={() => setMobileOpen(false)}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  isActive
                    ? 'bg-indigo-50 text-indigo-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`
              }
            >
              <Icon className="h-4.5 w-4.5 shrink-0" />
              <span className="truncate">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      <div className="p-3 border-t border-slate-100">
        {tenant && !user?.isSuperAdmin && (
          <div className="mb-2.5 px-3 py-2 rounded-xl bg-slate-50 border border-slate-100 text-xs">
            <div className="flex items-center justify-between text-slate-500">
              <span>Plan {tenant.planName}</span>
              <span className="font-mono-num font-semibold text-slate-700">
                {tenant.currencyCode} · IVA {Number(tenant.defaultTaxRate)}%
              </span>
            </div>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 px-2 py-1.5">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-900 truncate">{user?.name}</p>
            <p className="text-xs text-slate-500 truncate">
              {user ? ROLE_LABELS[user.role] : ''}
            </p>
          </div>
          <button
            onClick={handleLogout}
            title="Cerrar sesión"
            className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors shrink-0"
          >
            <LogOut className="h-4.5 w-4.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      {/* Desktop sidebar */}
      <aside className="no-print hidden lg:block shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="absolute inset-0 bg-slate-950/40"
            onClick={() => setMobileOpen(false)}
          />
          <div className="relative z-10 h-full">{sidebarContent}</div>
        </div>
      )}

      {/* Main area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="no-print h-16 bg-white border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 hover:bg-slate-100"
            >
              <Menu className="h-5 w-5" />
            </button>
            {!user?.isSuperAdmin && branches.length > 0 && (
              <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5">
                <Building2 className="h-4 w-4 text-indigo-600 shrink-0" />
                <select
                  value={activeBranchId}
                  onChange={(e) => setActiveBranchId(e.target.value)}
                  className="bg-transparent text-sm font-medium text-slate-800 focus:outline-none pr-1 cursor-pointer max-w-[200px] sm:max-w-[280px]"
                  aria-label="Sucursal activa"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>
            )}
            {user?.isSuperAdmin && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 border border-indigo-200 px-3 py-1 text-xs font-semibold text-indigo-700">
                <ShieldCheck className="h-3.5 w-3.5" />
                Administración Global SaaS
              </span>
            )}
          </div>

          <div className="flex items-center gap-2.5">
            {!user?.isSuperAdmin &&
              user &&
              ['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER'].includes(user.role) && (
                <Link
                  to="/pos"
                  className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 text-sm font-semibold shadow-sm transition-colors"
                >
                  <ShoppingCart className="h-4 w-4" />
                  <span className="hidden sm:inline">Abrir POS</span>
                </Link>
              )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
