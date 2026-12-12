'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { RefreshCw, LogOut, Clock, Users } from 'lucide-react';
import { Card, Badge, Button, Modal, cn } from './kit';

function formatIstDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }) + ' IST'
  );
}

function formatIstTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }) + ' IST'
  );
}

function formatIstDate(iso: string | null | undefined, istDateFallback?: string): string {
  if (istDateFallback && /^\d{4}-\d{2}-\d{2}$/.test(istDateFallback)) {
    const [y, m, d] = istDateFallback.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  }
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.round(sec || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function sessionStatusLabel(s: any): { label: string; tone: 'success' | 'neutral' | 'warning' | 'danger' } {
  if (s.status === 'Online') return { label: 'Online', tone: 'success' };
  if (s.logoutType === 'explicit') return { label: 'Logged Out', tone: 'neutral' };
  if (s.logoutType === 'forced') return { label: `Forced Logout${s.forcedBy ? ` (${s.forcedBy})` : ''}`, tone: 'danger' };
  if (s.logoutType === 'inactivity') return { label: 'Inactive (Auto-Offline)', tone: 'warning' };
  if (s.logoutType === 'expired') return { label: 'Session Expired', tone: 'neutral' };
  return { label: 'Offline', tone: 'neutral' };
}

export function CallerAttendanceSection({ isPrivileged }: { isPrivileged: boolean }) {
  const [range, setRange] = useState<'today' | 'yesterday' | '7d' | '30d' | 'custom'>('today');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [detailCaller, setDetailCaller] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    callerSummaries: any[];
    sessions: any[];
    startIst?: string;
    endIst?: string;
  }>({ callerSummaries: [], sessions: [] });

  const loadSessions = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ range });
      if (range === 'custom') {
        if (dateFrom) qs.set('dateFrom', dateFrom);
        if (dateTo) qs.set('dateTo', dateTo);
      }
      if (selectedUserId) qs.set('userId', selectedUserId);
      const res = await fetch(`/api/sessions?${qs.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        setData({
          callerSummaries: Array.isArray(json.callerSummaries) ? json.callerSummaries : [],
          sessions: Array.isArray(json.sessions) ? json.sessions : [],
          startIst: json.startIst,
          endIst: json.endIst,
        });
      }
    } finally {
      setLoading(false);
    }
  }, [range, dateFrom, dateTo, selectedUserId]);

  useEffect(() => {
    loadSessions();
    const t = setInterval(loadSessions, 60000);
    return () => clearInterval(t);
  }, [loadSessions]);

  const handleForceLogout = async (sessionId: string, name: string) => {
    try {
      const res = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'force_logout', sessionId }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to end session');
      }
      toast.success(`Ended active session for ${name}`);
      await loadSessions();
    } catch (e: any) {
      toast.error(e?.message || 'Force logout failed');
    }
  };

  if (!isPrivileged) return null;

  return (
    <Card variant="clean" className="p-5 sm:p-6 space-y-5" data-testid="caller-attendance-section">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-[#1C2433] flex items-center gap-2">
            <Users className="w-4 h-4 text-brand" />
            Caller Attendance & Login History
          </h2>
          <p className="text-xs text-[#778196] mt-0.5">
            Real-time caller presence, daily active duration, and login/logout history (Asia/Kolkata IST)
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            data-testid="attendance-range-select"
            value={range}
            onChange={(e) => setRange(e.target.value as any)}
            className="h-9 rounded-xl neu-inset px-3 text-xs text-[#1C2433] outline-none"
          >
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="custom">Custom date range</option>
          </select>

          {range === 'custom' && (
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
              />
              <span className="text-xs text-[#778196]">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
              />
            </div>
          )}

          <select
            data-testid="attendance-caller-select"
            value={selectedUserId}
            onChange={(e) => setSelectedUserId(e.target.value)}
            className="h-9 rounded-xl neu-inset px-3 text-xs text-[#1C2433] outline-none"
          >
            <option value="">All Employees</option>
            {data.callerSummaries.map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.name}
              </option>
            ))}
          </select>

          <Button size="sm" variant="secondary" onClick={loadSessions} loading={loading}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Individual Caller Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-testid="caller-attendance-cards">
        {data.callerSummaries.map((c) => (
          <div
            key={c.userId}
            data-testid={`caller-attendance-card-${c.email}`}
            className="p-4 rounded-2xl neu-surface border border-[#E1E5ED]/80 space-y-3"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-semibold text-sm text-[#1C2433] truncate">{c.name}</p>
                <p className="text-[11px] text-[#778196] truncate">
                  {c.email}
                  {c.operationalCompany ? ` · ${c.operationalCompany}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <Badge
                  tone={
                    c.status === 'Online'
                      ? 'success'
                      : c.status === 'Inactive'
                      ? 'warning'
                      : 'neutral'
                  }
                >
                  <span
                    className={cn(
                      'inline-block w-1.5 h-1.5 rounded-full mr-1',
                      c.status === 'Online'
                        ? 'bg-[#26A879]'
                        : c.status === 'Inactive'
                        ? 'bg-[#E7A23A]'
                        : 'bg-[#778196]'
                    )}
                  />
                  {c.status}
                </Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs pt-2 border-t border-[#E1E5ED]/70">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#778196]">First Login Today</p>
                <p className="font-medium text-[#1C2433] tabular-nums mt-0.5">{formatIstTime(c.firstLoginAt)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#778196]">Recent Logout</p>
                <p className="font-medium text-[#1C2433] tabular-nums mt-0.5">{formatIstTime(c.mostRecentLogoutAt)}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#778196]">Active Today</p>
                <p className="font-semibold text-brand tabular-nums mt-0.5">
                  {formatDuration(c.totalActiveSecToday)}
                </p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wider text-[#778196]">Inactive / Sessions</p>
                <p className="font-medium text-[#1C2433] tabular-nums mt-0.5">
                  {formatDuration(c.totalInactiveSecToday || 0)} · {c.sessionsToday}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E1E5ED]/70 text-[11px] text-[#778196]">
              <span className="inline-flex items-center gap-1 truncate">
                <Clock className="w-3 h-3 shrink-0" />
                Last seen: {formatIstTime(c.lastSeenAt)}
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setDetailCaller(c)}
                  data-testid={`caller-attendance-history-btn-${c.email}`}
                  className="text-brand hover:underline font-medium"
                >
                  History
                </button>
                {c.status === 'Online' && c.activeSessionId && (
                  <button
                    type="button"
                    onClick={() => handleForceLogout(c.activeSessionId, c.name)}
                    className="inline-flex items-center gap-1 text-[#E15B63] hover:underline font-medium"
                  >
                    <LogOut className="w-3 h-3" />
                    Force Logout
                  </button>
                )}
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* Detailed Login / Logout History Table */}
      <div className="rounded-xl border border-[#E1E5ED] overflow-hidden bg-white" data-testid="caller-session-history-table">
        <div className="px-4 py-2.5 bg-[#F4F6FA] border-b border-[#E1E5ED] flex items-center justify-between text-xs">
          <span className="font-semibold text-[#1C2433]">
            Login & Logout History ({data.sessions.length})
          </span>
          <span className="text-[11px] text-[#778196]">
            {data.startIst === data.endIst ? data.startIst : `${data.startIst} → ${data.endIst}`} · IST
          </span>
        </div>

        {data.sessions.length === 0 ? (
          <p className="px-4 py-6 text-xs text-[#778196] text-center">
            No login sessions recorded for this period yet.
          </p>
        ) : (
          <div className="w-full overflow-x-auto max-h-80 overflow-y-auto">
            <table className="w-full min-w-[900px] table-fixed text-xs text-left border-collapse">
              <colgroup>
                <col className="w-[150px]" />
                <col className="w-[90px]" />
                <col className="w-[110px]" />
                <col className="w-[175px]" />
                <col className="w-[175px]" />
                <col className="w-[100px]" />
                <col className="w-[160px]" />
              </colgroup>
              <thead className="bg-[#F4F6FA] text-[#5B6478] uppercase text-[10px] font-semibold tracking-wider sticky top-0 z-10 border-b border-[#E1E5ED]">
                <tr>
                  <th className="px-4 py-2.5">Employee</th>
                  <th className="px-4 py-2.5">Role</th>
                  <th className="px-4 py-2.5">Date</th>
                  <th className="px-4 py-2.5">Login (IST)</th>
                  <th className="px-4 py-2.5">Logout (IST)</th>
                  <th className="px-4 py-2.5">Duration</th>
                  <th className="px-4 py-2.5">Session Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E1E5ED]/80">
                {data.sessions.map((s) => {
                  const st = sessionStatusLabel(s);
                  return (
                    <tr key={s.id} className="hover:bg-[#F5F7FB]">
                      <td className="px-4 py-2.5 font-medium text-[#1C2433] truncate" title={s.employeeName}>
                        {s.employeeName}
                      </td>
                      <td className="px-4 py-2.5 text-[#5B6478]">{s.role}</td>
                      <td className="px-4 py-2.5 tabular-nums text-[#1C2433]">
                        {formatIstDate(s.loginAt, s.istDate)}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-[#1C2433]">
                        {formatIstDateTime(s.loginAt)}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-[#5B6478]">
                        {s.logoutAt ? formatIstDateTime(s.logoutAt) : s.status === 'Online' ? 'Active' : '—'}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums font-medium text-[#1C2433]">
                        {formatDuration(s.durationSec)}
                      </td>
                      <td className="px-4 py-2.5">
                        <Badge tone={st.tone}>{st.label}</Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Individual Caller Attendance History Modal */}
      <Modal
        open={Boolean(detailCaller)}
        onClose={() => setDetailCaller(null)}
        title={detailCaller ? `${detailCaller.name} — Attendance & Session History` : 'Attendance History'}
        description={
          detailCaller
            ? `${detailCaller.email} · ${data.startIst === data.endIst ? data.startIst : `${data.startIst} to ${data.endIst}`} (IST)`
            : ''
        }
        testid="caller-attendance-detail-modal"
      >
        {detailCaller && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded-xl neu-surface">
                <p className="text-[10px] uppercase text-[#778196]">Status</p>
                <p className="font-semibold text-[#1C2433] mt-0.5">{detailCaller.status}</p>
              </div>
              <div className="p-3 rounded-xl neu-surface">
                <p className="text-[10px] uppercase text-[#778196]">Sessions Today</p>
                <p className="font-semibold text-[#1C2433] mt-0.5">{detailCaller.sessionsToday}</p>
              </div>
              <div className="p-3 rounded-xl neu-surface">
                <p className="text-[10px] uppercase text-[#778196]">Active Today</p>
                <p className="font-semibold text-brand mt-0.5">{formatDuration(detailCaller.totalActiveSecToday)}</p>
              </div>
              <div className="p-3 rounded-xl neu-surface">
                <p className="text-[10px] uppercase text-[#778196]">Inactive Today</p>
                <p className="font-semibold text-[#E7A23A] mt-0.5">
                  {formatDuration(detailCaller.totalInactiveSecToday || 0)}
                </p>
              </div>
            </div>

            <div className="max-h-72 overflow-y-auto divide-y divide-[#E1E5ED] border border-[#E1E5ED] rounded-xl bg-white">
              {data.sessions.filter((s) => s.userId === detailCaller.userId).length === 0 ? (
                <p className="p-4 text-xs text-[#778196] text-center">
                  No sessions recorded for {detailCaller.name} in this date range.
                </p>
              ) : (
                data.sessions
                  .filter((s) => s.userId === detailCaller.userId)
                  .map((s) => {
                    const st = sessionStatusLabel(s);
                    return (
                      <div key={s.id} className="p-3 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <Badge tone={st.tone}>{st.label}</Badge>
                            <span className="font-medium text-[#1C2433] tabular-nums">
                              {formatIstDate(s.loginAt, s.istDate)}
                            </span>
                            <span className="text-[10px] text-[#778196]" title={s.id}>
                              SID: {String(s.id).slice(0, 8)}
                            </span>
                          </div>
                          <p className="text-[#5B6478] tabular-nums">
                            Login: {formatIstTime(s.loginAt)} · Logout:{' '}
                            {s.logoutAt ? formatIstTime(s.logoutAt) : s.status === 'Online' ? 'Active' : 'Not received'} ·
                            Last active: {formatIstTime(s.lastActiveAt)}
                          </p>
                        </div>
                        <span className="font-semibold text-[#1C2433] tabular-nums">
                          {formatDuration(s.durationSec)}
                        </span>
                      </div>
                    );
                  })
              )}
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
