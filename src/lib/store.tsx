'use client';

import React, { createContext, useContext, useEffect, useState, useMemo } from 'react';
import { MotionConfig } from 'framer-motion';

export type WorkspaceScope = 'ALL' | 'BrainNeti' | 'StartAppGuru';

export function normalizeCompanyScope(val?: string | null): 'BrainNeti' | 'StartAppGuru' | null {
  const s = String(val || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  if (!s) return null;
  if (s === 'brainneti' || s.includes('brainneti')) return 'BrainNeti';
  if (s === 'startappguru' || s.includes('startappguru')) return 'StartAppGuru';
  return null;
}

export function matchesWorkspaceScope(
  record: any,
  workspace: WorkspaceScope,
  team?: Array<{ id?: string; operationalCompany?: string | null }>
): boolean {
  if (workspace === 'ALL') return true;
  const op = normalizeCompanyScope(record?.operationalCompany);
  if (op) return op === workspace;
  const comp = normalizeCompanyScope(record?.company) || normalizeCompanyScope(record?.category);
  if (comp) return comp === workspace;
  const ownerId = record?.assignedTo || record?.owner || record?.employeeId || record?.callerId;
  if (ownerId && Array.isArray(team)) {
    const member = team.find((m) => m.id === ownerId);
    const memberOp = normalizeCompanyScope(member?.operationalCompany);
    if (memberOp) return memberOp === workspace;
  }
  return workspace === 'StartAppGuru';
}

const Ctx = createContext<any>(null);

export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<any>({
    session: null,
    brand: {
      name: 'StartAppGuru CRM',
      short: 'StartAppGuru',
      logo: '/logo.png',
      favicon: '/logo.png',
      primary: '#1E2B6D',
      secondary: '#22C55E',
      loginHeadline: 'Accelerate your entire revenue engine',
      loginSub: 'Manage leads, run telecalling campaigns, record calls and grow your business — all in one platform.',
      company: {
        legal: 'Start App Guru Pvt. Ltd.',
        gst: '',
        email: 'hello@startappguru.com',
        phone: '',
        website: 'https://startappguru.com',
        address: '',
      },
    },
    bot: {
      name: 'Nexa',
      greeting: 'Namaste! I am Nexa, your AI assistant. How can I help you today?',
      qualify: true,
      booking: true,
      handoff: true,
    },
    orgs: [],
    employees: [],
    leads: [],
    customers: [],
    tasks: [],
    todos: [],
    events: [],
    reminders: [],
    notifications: [],
    campaigns: [],
    calls: [],
    notes: [],
    invoices: [],
    channels: [],
    messages: [],
    tickets: [],
    workflows: [],
    runs: [],
    integrations: [],
    activity: [],
    enquiries: [],
    subscription: { plan: 'Pro', seats: 4, renews: '2026-12-31' },
    billing: [],
    formFields: [],
    kb: [],
    permissions: {},
    system: { maintenance: false, signups: false, twoFactor: false, region: 'Mumbai (ap-south-1)' },
    features: {},
  });

  const [loading, setLoading] = useState(true);
  const [workspace, setWorkspaceState] = useState<WorkspaceScope>(() => {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('aetherx_workspace');
      if (saved === 'BrainNeti' || saved === 'StartAppGuru' || saved === 'ALL') return saved;
    }
    return 'ALL';
  });
  const inFlightRef = React.useRef(false);

  const isCallerSession = state.session?.role === 'Caller';
  const callerCompanyScope = normalizeCompanyScope(state.session?.operationalCompany);
  const effectiveWorkspace: WorkspaceScope = isCallerSession && callerCompanyScope ? callerCompanyScope : workspace;

  useEffect(() => {
    if (isCallerSession && callerCompanyScope) {
      setWorkspaceState(callerCompanyScope);
    }
  }, [isCallerSession, callerCompanyScope]);

  const setWorkspace = (next: WorkspaceScope) => {
    if (isCallerSession && callerCompanyScope) return;
    setWorkspaceState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('aetherx_workspace', next);
    }
  };

  const fetchCrmData = async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    const retryDelays = [600, 1500];
    try {
      let lastErr: any = null;
      for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 45000);
        try {
          const res = await fetch('/api/crm/data', {
            cache: 'no-store',
            credentials: 'same-origin',
            signal: controller.signal,
          });
          clearTimeout(timeoutId);

          if (res.status === 401) {
            setState((prev: any) => ({ ...prev, session: null }));
            if (
              typeof window !== 'undefined' &&
              (window.location.pathname.startsWith('/app') || window.location.pathname.startsWith('/admin'))
            ) {
              window.location.replace('/login');
            }
            return;
          }

          if (res.ok) {
            const data = await res.json();
            setState((prev: any) => ({
              ...prev,
              ...data,
              lastSyncAt: new Date().toISOString(),
              syncError: '',
            }));
            return;
          }

          if ([502, 503, 504].includes(res.status) && attempt < retryDelays.length) {
            await new Promise((r) => setTimeout(r, retryDelays[attempt]));
            continue;
          }

          const errPayload = await res.json().catch(() => ({}));
          setState((prev: any) => ({
            ...prev,
            syncError: errPayload?.error || `Sync warning (${res.status})`,
          }));
          return;
        } catch (e: any) {
          clearTimeout(timeoutId);
          lastErr = e;
          if (attempt < retryDelays.length) {
            await new Promise((r) => setTimeout(r, retryDelays[attempt]));
            continue;
          }
        }
      }

      console.error('Failed to load CRM data after retries', lastErr);
      setState((prev: any) => ({
        ...prev,
        syncError:
          lastErr?.name === 'AbortError'
            ? 'Server took too long to respond — please retry.'
            : 'Unable to reach CRM server — check your connection or retry.',
      }));
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  };

  const refreshCalls = async () => {
    try {
      const res = await fetch('/api/crm/data?scope=calls', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!res.ok) return;
      const data = await res.json();
      setState((prev: any) => ({
        ...prev,
        ...(Array.isArray(data.calls) ? { calls: data.calls } : {}),
        ...(Array.isArray(data.activity) ? { activity: data.activity } : {}),
        ...(Array.isArray(data.notifications) ? { notifications: data.notifications } : {}),
        lastSyncAt: new Date().toISOString(),
      }));
    } catch {
      // background call refresh best-effort
    }
  };

  useEffect(() => {
    const isLoginRoute = () => typeof window !== 'undefined' && window.location.pathname === '/login';
    if (!isLoginRoute()) fetchCrmData();
    const timer = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        !isLoginRoute()
      ) {
        fetchCrmData();
      }
    }, 60000);
    const callTimer = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        (typeof navigator === 'undefined' || navigator.onLine !== false) &&
        !isLoginRoute()
      ) {
        void refreshCalls();
      }
    }, 20000);
    const onVis = () => {
      if (document.visibilityState === 'visible' && !isLoginRoute()) {
        fetch('/api/sessions/heartbeat', { method: 'POST' })
          .then((r) => {
            if (r.status === 401 && typeof window !== 'undefined') window.location.href = '/login';
          })
          .catch(() => {});
        void refreshCalls();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVis);
    }
    return () => {
      clearInterval(timer);
      clearInterval(callTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVis);
      }
    };
  }, []);

  // Update brand CSS variables whenever brand colors change
  useEffect(() => {
    if (state.brand) {
      const b = state.brand;
      const root = document.documentElement;
      root.style.setProperty('--brand', b.primary || '#1D4ED8');
      root.style.setProperty('--brand2', b.secondary || '#0EA5E9');
      document.title = `${b.name || 'AetherX'} · Business Platform`;
    }
  }, [state.brand]);

  const api = useMemo(() => {
    const add = async (col: string, item: any) => {
      try {
        const res = await fetch(`/api/crm/${col}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || `Failed to save ${col} (${res.status})`);
        }
        const created = data.item;
        setState((s: any) => ({
          ...s,
          [col]: [created, ...(s[col] || []).filter((x: any) => x.id !== created.id)],
          lastSyncAt: new Date().toISOString(),
        }));
        return created;
      } catch (err) {
        console.error(`Failed to add item to ${col}`, err);
        throw err;
      }
    };

    const update = async (col: string, id: string, patch: any) => {
      try {
        const res = await fetch(`/api/crm/${col}/${id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || `Failed to update ${col} (${res.status})`);
        }
        const saved = data.item || patch;
        setState((s: any) => ({
          ...s,
          [col]: (s[col] || []).map((x: any) => (x.id === id ? { ...x, ...saved } : x)),
          ...(data.activity ? { activity: [data.activity, ...(s.activity || [])] } : {}),
          lastSyncAt: new Date().toISOString(),
        }));
        return saved;
      } catch (err) {
        console.error(`Failed to update ${col} item ${id}`, err);
        throw err;
      }
    };

    const remove = async (col: string, id: string) => {
      try {
        const res = await fetch(`/api/crm/${col}/${id}`, {
          method: 'DELETE',
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data?.error || `Failed to delete ${col} (${res.status})`);
        }
        setState((s: any) => ({
          ...s,
          [col]: (s[col] || []).filter((x: any) => x.id !== id),
          lastSyncAt: new Date().toISOString(),
        }));
        return true;
      } catch (err) {
        console.error(`Failed to delete ${col} item ${id}`, err);
        throw err;
      }
    };

    const notify = async (title: string, body: string, type = 'system') => {
      const notif = {
        title,
        body,
        type,
        time: new Date().toISOString(),
        read: false,
      };
      await add('notifications', notif);
    };

    const log = async (who: string, what: string, target: string, type = 'system') => {
      const act = {
        who,
        what,
        target,
        type,
        time: new Date().toISOString(),
      };
      await add('activity', act);
    };

    const set = (key: string, val: any) => {
      setState((s: any) => ({
        ...s,
        [key]: typeof val === 'function' ? val(s[key]) : val,
      }));
    };

    const reset = async () => {
      try {
        await fetch('/api/crm/data', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reset' }),
        });
        await fetchCrmData();
      } catch (e) {
        console.error('Reset failed', e);
      }
    };

    const logout = async () => {
      try {
        await fetch('/api/auth/logout', { method: 'POST', cache: 'no-store' });
      } catch {
        // ignore
      }
      setState((s: any) => ({ ...s, session: null }));
      if (typeof window !== 'undefined') {
        window.location.href = '/login';
      }
    };

    return {
      state,
      loading,
      workspace: effectiveWorkspace,
      setWorkspace,
      add,
      update,
      remove,
      set,
      notify,
      log,
      reset,
      logout,
      refresh: fetchCrmData,
      refreshCalls,
    };
  }, [state, loading, effectiveWorkspace]);

  return (
    <MotionConfig reducedMotion="user">
      <Ctx.Provider value={api}>{children}</Ctx.Provider>
    </MotionConfig>
  );
}

export const useStore = () => {
  const context = useContext(Ctx);
  if (!context) {
    throw new Error('useStore must be used within a StoreProvider');
  }
  return context;
};
