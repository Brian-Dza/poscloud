import type { Role } from '@poscloud/shared';
import React from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './components/layout/AppLayout';
import { useAuth } from './contexts/AuthContext';
import { CashSessionsPage } from './pages/CashSessionsPage';
import { CatalogPage } from './pages/CatalogPage';
import { CustomersPage } from './pages/CustomersPage';
import { DashboardPage } from './pages/DashboardPage';
import { InventoryPage } from './pages/InventoryPage';
import { LoginPage } from './pages/LoginPage';
import { PosPage } from './pages/PosPage';
import { PurchasesPage } from './pages/PurchasesPage';
import { RegisterTenantPage } from './pages/RegisterTenantPage';
import { SalesHistoryPage } from './pages/SalesHistoryPage';
import { SettingsPage } from './pages/SettingsPage';
import { SuperAdminTenantsPage } from './pages/SuperAdminTenantsPage';
import { TransfersPage } from './pages/TransfersPage';

function defaultHomeForRole(user: { isSuperAdmin: boolean; role: Role }): string {
  if (user.isSuperAdmin) return '/admin/tenants';
  if (user.role === 'CASHIER') return '/pos';
  if (user.role === 'INVENTORY_CLERK') return '/inventory';
  return '/dashboard';
}

function ProtectedRoute({
  children,
  superAdminOnly = false,
  allowedRoles,
}: {
  children: React.ReactNode;
  superAdminOnly?: boolean;
  allowedRoles?: Role[];
}) {
  const { user, loading } = useAuth();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-slate-500 text-sm">
        Cargando POSCloud...
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (superAdminOnly && !user.isSuperAdmin) {
    return <Navigate to={defaultHomeForRole(user)} replace />;
  }
  if (!superAdminOnly && user.isSuperAdmin) {
    return <Navigate to="/admin/tenants" replace />;
  }
  if (allowedRoles && !allowedRoles.includes(user.role)) {
    return <Navigate to={defaultHomeForRole(user)} replace />;
  }
  return <>{children}</>;
}

function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={defaultHomeForRole(user)} replace />;
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterTenantPage />} />
      <Route path="/" element={<HomeRedirect />} />

      {/* Dedicated full-screen POS Terminal */}
      <Route
        path="/pos"
        element={
          <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
            <PosPage />
          </ProtectedRoute>
        }
      />

      {/* Super Admin shell */}
      <Route
        element={
          <ProtectedRoute superAdminOnly>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route path="/admin/tenants" element={<SuperAdminTenantsPage />} />
      </Route>

      {/* Tenant Backoffice shell */}
      <Route
        element={
          <ProtectedRoute>
            <AppLayout />
          </ProtectedRoute>
        }
      >
        <Route
          path="/dashboard"
          element={
            <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER']}>
              <DashboardPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/cash"
          element={
            <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <CashSessionsPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/sales"
          element={
            <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <SalesHistoryPage />
            </ProtectedRoute>
          }
        />
        <Route path="/catalog" element={<CatalogPage />} />
        <Route path="/inventory" element={<InventoryPage />} />
        <Route
          path="/transfers"
          element={
            <ProtectedRoute
              allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK']}
            >
              <TransfersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/purchases"
          element={
            <ProtectedRoute
              allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'INVENTORY_CLERK']}
            >
              <PurchasesPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/customers"
          element={
            <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER', 'CASHIER']}>
              <CustomersPage />
            </ProtectedRoute>
          }
        />
        <Route
          path="/settings"
          element={
            <ProtectedRoute allowedRoles={['TENANT_ADMIN', 'BRANCH_MANAGER']}>
              <SettingsPage />
            </ProtectedRoute>
          }
        />
      </Route>

      <Route path="*" element={<HomeRedirect />} />
    </Routes>
  );
}
