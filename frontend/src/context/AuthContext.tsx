import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { reauthManager } from '../utils/reauthManager';
import { isMockAuthMode } from '../config/appConfig';
import { setDataCacheScope } from '../utils/dataCache';
import { clearAllFamilyPhotoDrafts } from '../utils/familyPhotoDraftCache';

const COLD_START_REAUTH_KEY = 'thweb_cold_reauth_ts';
const COLD_START_REAUTH_COOLDOWN_MS = 15_000;
const COLD_START_RETRY_DELAYS_MS = [400, 1000];
const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);

function waitMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function tryAutoRedirectToOAuth(): boolean {
  if (typeof window === 'undefined') return false;
  if (isMockAuthMode()) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

  try {
    const lastAttempt = sessionStorage.getItem(COLD_START_REAUTH_KEY);
    if (lastAttempt) {
      const elapsed = Date.now() - Number(lastAttempt);
      if (!Number.isNaN(elapsed) && elapsed >= 0 && elapsed < COLD_START_REAUTH_COOLDOWN_MS) {
        return false;
      }
    }
    sessionStorage.setItem(COLD_START_REAUTH_KEY, String(Date.now()));
  } catch {
    // Ignore sessionStorage errors and proceed with redirect
  }

  const rd = `${window.location.pathname}${window.location.search}${window.location.hash}` || '/';
  window.location.replace(`/oauth2/start?rd=${encodeURIComponent(rd)}`);
  return true;
}

export type SimulationIdentityMode = 'target' | 'self' | 'none';

export interface SimulationInfo {
  active: boolean;
  mode: 'user' | 'custom';
  identity_mode?: SimulationIdentityMode;
  read_only?: boolean;
  simulated_user?: string;
  simulated_roles?: string[];
  simulated_permissions?: string[];
  original_email: string;
  original_roles: string[];
  original_effective_permissions: string[];
}

interface User {
  email: string;
  first_name?: string;
  roles: string[];
  permissions: string[];
  effective_permissions: string[];
  family_id?: string;
  parent_id?: string;
  employee_id?: string;
  simulation?: SimulationInfo;
}

export type AuthErrorKind = 'network' | 'server' | 'forbidden';

export interface AuthError {
  kind: AuthErrorKind;
  message: string;
  email?: string;
  status?: number;
}

export interface RefreshUserOptions {
  skipAutoRetry?: boolean;
}

interface AuthContextType {
  user: User | null;
  authError: AuthError | null;
  token: string | null;
  login: (token: string) => void;
  logout: () => void;
  refreshUser: (options?: RefreshUserOptions) => Promise<void>;
  loading: boolean;
  hasPermission: (perm: string) => boolean;
  canSimulate: boolean;
  leaveSimulation: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const isKioskMode = (): boolean => {
  if (typeof window === 'undefined') return false;
  return (
    window.location.port === '1443' ||
    new URLSearchParams(window.location.search).get('kiosk') === 'true' ||
    Boolean((window as unknown as { __KIOSK_MODE__?: boolean }).__KIOSK_MODE__)
  );
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const kiosk = isKioskMode();
  const [user, setUser] = useState<User | null>(() => {
    if (kiosk) {
      return {
        email: 'kiosk@tablet',
        roles: ['kiosk'],
        permissions: [
          'dashboard.use',
          'allergies.summary.read',
          'meal_allergens.read',
          'meal_allergens.write',
        ],
        effective_permissions: [
          'dashboard.use',
          'allergies.summary.read',
          'meal_allergens.read',
          'meal_allergens.write',
        ],
      };
    }
    return null;
  });
  const [authError, setAuthError] = useState<AuthError | null>(null);
  const [token, setToken] = useState<string | null>(() => {
    if (kiosk) return null;
    return typeof localStorage !== 'undefined' ? localStorage.getItem('token') : null;
  });
  const [loading, setLoading] = useState(!kiosk);

  const userRef = useRef<User | null>(user);
  const tokenRef = useRef<string | null>(token);
  const refreshSeqRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    userRef.current = user;
    tokenRef.current = token;
  }, [user, token]);

  const login = (newToken: string) => {
    if (kiosk) return;
    setToken(newToken);
    localStorage.setItem('token', newToken);
  };

  const logout = () => {
    if (kiosk) {
      window.location.reload();
      return;
    }
    fetch('/api/simulation', { method: 'DELETE' }).catch(() => {});
    reauthManager.handleCancel();
    setToken(null);
    setUser(null);
    setAuthError(null);
    localStorage.removeItem('token');
    void clearAllFamilyPhotoDrafts();
    window.location.href = '/oauth2/sign_out';
  };

  const refreshUser = useCallback(async (options?: RefreshUserOptions) => {
    if (kiosk) {
      setLoading(false);
      return;
    }

    const requestSeq = ++refreshSeqRef.current;
    const isStale = () => !mountedRef.current || requestSeq !== refreshSeqRef.current;

    const headers: Record<string, string> = {
      'X-Skip-Reauth': 'true',
    };
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const isColdStart = !userRef.current;
    const allowAutoRetry =
      isColdStart &&
      !options?.skipAutoRetry &&
      (typeof navigator === 'undefined' || navigator.onLine !== false);
    const maxAttempts = allowAutoRetry ? COLD_START_RETRY_DELAYS_MS.length + 1 : 1;

    let redirecting = false;
    try {
      for (let attempt = 0; attempt < maxAttempts; attempt++) {
        if (isStale()) return;
        try {
          const res = await fetch('/api/me', { headers });
          if (isStale()) return;

          if (res.ok) {
            try {
              sessionStorage.removeItem(COLD_START_REAUTH_KEY);
            } catch {
              // ignore
            }
            const data = await res.json();
            if (isStale()) return;
            const simScope = data?.simulation?.active
              ? `${data.simulation.mode}:${data.simulation.identity_mode || ''}:${data.simulation.simulated_user || ''}:${(data.simulation.simulated_roles || []).join(',')}:${(data.simulation.simulated_permissions || []).join(',')}`
              : 'none';
            setDataCacheScope(`${data?.email || ''}|${simScope}|${token || ''}`);
            setUser(data);
            setAuthError(null);
            return;
          }

          if (res.status === 401 || (res.status === 403 && (res.headers.get('content-type') || '').includes('text/html'))) {
            // If user was already authenticated, do NOT unmount Dashboard! Keep state and trigger re-auth.
            if (userRef.current) {
              reauthManager.promptReauth();
            } else if (tryAutoRedirectToOAuth()) {
              // Keep loading=true while navigating to /oauth2/start to avoid flashing LandingPage
              redirecting = true;
              return;
            } else {
              setUser(null);
              setAuthError(null);
            }
            return;
          }

          if (res.status >= 500) {
            const hasMoreRetries = attempt < maxAttempts - 1 && TRANSIENT_HTTP_STATUSES.has(res.status);
            if (hasMoreRetries) {
              await waitMs(COLD_START_RETRY_DELAYS_MS[attempt]);
              continue;
            }
            if (!userRef.current) {
              const errData = await res.json().catch(() => ({}));
              if (isStale()) return;
              setUser(null);
              setAuthError({
                kind: 'server',
                message: errData.error || `HTTP ${res.status}`,
                status: res.status,
              });
            }
            return;
          }

          const errData = await res.json().catch(() => ({}));
          if (isStale()) return;
          setUser(null);
          setAuthError({
            kind: 'forbidden',
            message: errData.error || 'User not allowed',
            email: errData.email || undefined,
            status: res.status,
          });
          return;
        } catch (err: unknown) {
          if (isStale()) return;
          const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
          if (attempt < maxAttempts - 1 && isOnline) {
            await waitMs(COLD_START_RETRY_DELAYS_MS[attempt]);
            continue;
          }
          if (!userRef.current) {
            const errorMsg = err instanceof Error ? err.message : 'Failed to fetch';
            setUser(null);
            setAuthError({ kind: 'network', message: errorMsg });
          }
          return;
        }
      }
    } finally {
      if (!redirecting && !isStale()) {
        setLoading(false);
      }
    }
  }, [kiosk, token]);

  useEffect(() => {
    reauthManager.configure({
      getIsAuthenticated: () => Boolean(userRef.current),
      getAuthToken: () => tokenRef.current,
      refreshUser,
    });
  }, [refreshUser]);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const hasPermission = (perm: string): boolean => {
    if (!user || !user.effective_permissions) return false;
    if (user.effective_permissions.includes('*') || user.effective_permissions.includes(perm)) {
      return true;
    }
    if (
      (perm === 'contacts.all.read' || perm === 'families.all.restrictedread') &&
      (user.effective_permissions.includes('contacts.all.read') ||
        user.effective_permissions.includes('families.all.restrictedread') ||
        user.effective_permissions.includes('families.all.read'))
    ) {
      return true;
    }
    if (perm === 'fees.self.read' && user.effective_permissions.includes('fees.all.read')) {
      return true;
    }
    if (perm === 'memberships.all.read' && user.effective_permissions.includes('memberships.all.write')) {
      return true;
    }
    if (
      perm === 'memberships.self.read' &&
      (user.effective_permissions.includes('memberships.all.read') || user.effective_permissions.includes('memberships.all.write'))
    ) {
      return true;
    }
    if (perm === 'employees.all.read' && user.effective_permissions.includes('employees.all.write')) {
      return true;
    }
    if (perm === 'allergies.children.read' && user.effective_permissions.includes('allergies.children.write')) {
      return true;
    }
    if (perm === 'allergies.employees.read' && user.effective_permissions.includes('allergies.employees.write')) {
      return true;
    }
    if (perm === 'meal_allergens.read' && user.effective_permissions.includes('meal_allergens.write')) {
      return true;
    }
    if (perm === 'jobs.all.read' && user.effective_permissions.includes('jobs.all.write')) {
      return true;
    }
    if (perm === 'job.role_assignment.read' && user.effective_permissions.includes('job.role_assignment.write')) {
      return true;
    }
    if (perm === 'volunteers.absences.read' && user.effective_permissions.includes('volunteers.absences.write')) {
      return true;
    }
    if (
      perm === 'events.all.read' &&
      (user.effective_permissions.includes('events.all.write') || user.effective_permissions.includes('events.all.import'))
    ) {
      return true;
    }
    if (
      (perm === 'hygiene.all.write' || perm === 'hygiene.all.read') &&
      user.effective_permissions.includes('hygiene.infektionsschutz.management')
    ) {
      return true;
    }
    return false;
  };

  const canSimulate = hasPermission('permissions.simulate');

  const leaveSimulation = useCallback(async () => {
    try {
      const headers: Record<string, string> = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      await fetch('/api/simulation', { method: 'DELETE', headers });
    } catch (e) {
      console.error('Failed to leave simulation:', e);
    }
    await refreshUser();
  }, [token, refreshUser]);

  return (
    <AuthContext.Provider value={{ user, authError, token, login, logout, refreshUser, loading, hasPermission, canSimulate, leaveSimulation }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
