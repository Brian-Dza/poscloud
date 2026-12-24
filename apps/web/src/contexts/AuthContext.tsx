import type { Role, TenantStatus } from '@poscloud/shared';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from 'react';
import {
  apiRequest,
  clearTokens,
  getAccessToken,
  setAccessToken,
  tryRefreshToken,
} from '../lib/api';

export interface AuthUser {
  id: string;
  tenantId: string | null;
  isSuperAdmin: boolean;
  role: Role;
  name: string;
  email: string;
  branchIds: string[];
}

export interface AuthTenant {
  id: string;
  name: string;
  slug: string;
  status: TenantStatus;
  planName: string;
  maxBranches: number;
  maxUsers: number;
  currencyCode: string;
  currencySymbol: string;
  defaultTaxRate: string;
  cashierMaxDiscountPct: string;
  taxId: string | null;
  receiptHeader: string | null;
  receiptFooter: string | null;
}

export interface AuthBranch {
  id: string;
  code: string;
  name: string;
  address: string | null;
  phone: string | null;
  allowNegativeStock: boolean;
  defaultTaxRate: string | null;
  isActive: boolean;
}

interface SessionPayload {
  accessToken: string;
  user: AuthUser;
  tenant: AuthTenant | null;
  branches: AuthBranch[];
}

interface AuthContextValue {
  user: AuthUser | null;
  tenant: AuthTenant | null;
  branches: AuthBranch[];
  activeBranchId: string;
  activeBranch: AuthBranch | null;
  loading: boolean;
  setActiveBranchId: (id: string) => void;
  applySession: (payload: SessionPayload) => void;
  refreshProfile: () => Promise<void>;
  logout: () => Promise<void>;
  hasRole: (...roles: Role[]) => boolean;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [tenant, setTenant] = useState<AuthTenant | null>(null);
  const [branches, setBranches] = useState<AuthBranch[]>([]);
  const [activeBranchId, setActiveBranchIdState] = useState<string>('');
  const [loading, setLoading] = useState(true);

  const pickBranch = useCallback(
    (t: AuthTenant | null, list: AuthBranch[]) => {
      if (!t || list.length === 0) {
        setActiveBranchIdState('');
        return;
      }
      const key = `poscloud_branch:${t.id}`;
      const saved = localStorage.getItem(key);
      if (saved && list.some((b) => b.id === saved)) {
        setActiveBranchIdState(saved);
      } else {
        setActiveBranchIdState(list[0]!.id);
        localStorage.setItem(key, list[0]!.id);
      }
    },
    [],
  );

  const applySession = useCallback(
    (payload: SessionPayload) => {
      setAccessToken(payload.accessToken);
      setUser(payload.user);
      setTenant(payload.tenant);
      setBranches(payload.branches ?? []);
      pickBranch(payload.tenant, payload.branches ?? []);
    },
    [pickBranch],
  );

  const setActiveBranchId = useCallback(
    (id: string) => {
      setActiveBranchIdState(id);
      if (tenant) {
        localStorage.setItem(`poscloud_branch:${tenant.id}`, id);
      }
    },
    [tenant],
  );

  const clearSession = useCallback(() => {
    clearTokens();
    setUser(null);
    setTenant(null);
    setBranches([]);
    setActiveBranchIdState('');
  }, []);

  const refreshProfile = useCallback(async () => {
    try {
      if (!getAccessToken()) {
        const restored = await tryRefreshToken();
        if (!restored) {
          clearSession();
          return;
        }
      }
      const data = await apiRequest<SessionPayload>('/api/auth/me');
      setAccessToken(data.accessToken);
      setUser(data.user);
      setTenant(data.tenant);
      setBranches(data.branches ?? []);
      pickBranch(data.tenant, data.branches ?? []);
    } catch {
      clearSession();
    } finally {
      setLoading(false);
    }
  }, [clearSession, pickBranch]);

  useEffect(() => {
    void refreshProfile();
    const onExpired = () => clearSession();
    window.addEventListener('poscloud:session-expired', onExpired);
    return () => window.removeEventListener('poscloud:session-expired', onExpired);
  }, [refreshProfile, clearSession]);

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', {
        method: 'POST',
        body: {},
        skipAuthRetry: true,
      });
    } catch {
      // ignore network error on logout
    }
    clearSession();
  }, [clearSession]);

  const hasRole = useCallback(
    (...roles: Role[]) => Boolean(user && roles.includes(user.role)),
    [user],
  );

  const activeBranch =
    branches.find((b) => b.id === activeBranchId) ?? branches[0] ?? null;

  return (
    <AuthContext.Provider
      value={{
        user,
        tenant,
        branches,
        activeBranchId: activeBranch?.id ?? '',
        activeBranch,
        loading,
        setActiveBranchId,
        applySession,
        refreshProfile,
        logout,
        hasRole,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return ctx;
}
