'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Video, Calendar, ExternalLink, AlertCircle, CheckCircle2, Copy, Link2Off, Users } from 'lucide-react';
import { useStore } from '@/lib/store';
import { Card, CardHead, Badge, Button, inputCls, fmtDate } from '@/components/kit';
import { toIstDateKey } from '@/lib/callAnalytics';

export function TeamsSettingsPanel() {
  const store = useStore();
  const { state } = store;
  const leads = state.leads || [];

  const [status, setStatus] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [scheduling, setScheduling] = useState(false);
  const [form, setForm] = useState({
    leadId: '',
    subject: 'Parent & Counsellor Consultation',
    date: toIstDateKey(new Date()),
    startTime: '15:00',
    endTime: '15:30',
    parentEmails: '',
    counsellorEmails: '',
    notes: '',
  });

  const loadStatus = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/integrations/teams/status', { cache: 'no-store' });
      const data = await res.json();
      setStatus(data);
    } catch {
      toast.error('Failed to check Microsoft Teams status');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadStatus();
  }, []);

  const redirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}/api/integrations/teams/callback`
      : '/api/integrations/teams/callback';

  const handleConnect = () => {
    if (!status?.configured) {
      toast.error(`Configure ${status?.missingEnv?.join(', ') || 'MS_TEAMS_CLIENT_ID & MS_TEAMS_CLIENT_SECRET'} first.`);
      return;
    }
    window.location.href = '/api/integrations/teams/auth';
  };

  const handleDisconnect = async () => {
    const res = await fetch('/api/integrations/teams/meetings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'disconnect' }),
    });
    if (res.ok) {
      toast.success('Microsoft Teams disconnected');
      void loadStatus();
    }
  };

  const handleSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setScheduling(true);
    try {
      const res = await fetch('/api/integrations/teams/meetings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to schedule Teams meeting');
      toast.success('Teams meeting scheduled & invites sent', {
        description: data.joinUrl ? 'Join link saved to lead & calendar.' : undefined,
      });
      await store.refresh();
      await loadStatus();
    } catch (err: any) {
      toast.error(err.message);
    } finally {
      setScheduling(false);
    }
  };

  return (
    <div className="space-y-4" data-testid="teams-integration-panel">
      <Card variant="clean" className="p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-[#4F52B2]/10 text-[#4F52B2] flex items-center justify-center">
              <Video className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-base font-semibold text-[#1C2433]">Microsoft Teams &amp; M365 Calendar</h3>
              <p className="text-xs text-[#778196]">
                Official Microsoft Entra OAuth for <strong>{status?.expectedAccount || 'info@startappguru.com'}</strong> — no passwords stored.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {loading ? (
              <Badge tone="neutral">Checking…</Badge>
            ) : (
              <Badge
                tone={
                  status?.connected
                    ? 'success'
                    : status?.configured
                    ? 'warning'
                    : 'danger'
                }
                data-testid="teams-status-badge"
              >
                {status?.statusLabel || 'Credentials Pending'}
              </Badge>
            )}
          </div>
        </div>

        {!loading && !status?.configured && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1.5">
            <p className="font-semibold flex items-center gap-1.5">
              <AlertCircle className="w-4 h-4 text-amber-600" />
              Credentials / Azure App Registration Pending
            </p>
            <p>
              Missing server environment variables:{' '}
              <code className="font-mono bg-amber-100 px-1 rounded">
                {(status?.missingEnv || ['MS_TEAMS_CLIENT_ID', 'MS_TEAMS_CLIENT_SECRET']).join(', ')}
              </code>
              . Optional: <code className="font-mono bg-amber-100 px-1 rounded">MS_TEAMS_TENANT_ID</code>.
            </p>
            <p className="text-[11px] text-amber-800">
              Required Microsoft Graph delegated permissions: <code className="font-mono">User.Read</code>,{' '}
              <code className="font-mono">Calendars.ReadWrite</code>,{' '}
              <code className="font-mono">OnlineMeetings.ReadWrite</code>, <code className="font-mono">offline_access</code>.
            </p>
          </div>
        )}

        {!loading && status?.configured && !status?.connected && (
          <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-semibold">Client OAuth Consent Pending</p>
              <p>Sign in with {status.expectedAccount} via Microsoft to authorize Teams meeting scheduling.</p>
            </div>
            <Button onClick={handleConnect} data-testid="teams-connect-btn">
              Connect Microsoft 365
            </Button>
          </div>
        )}

        {!loading && status?.connected && (
          <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <div>
                <p className="font-semibold">
                  Connected as {status.accountName} ({status.accountEmail})
                </p>
                <p className="text-[11px] text-emerald-700">Scopes: {status.grantedScopes}</p>
              </div>
            </div>
            <Button variant="secondary" size="sm" onClick={handleDisconnect}>
              <Link2Off className="w-3.5 h-3.5" />
              Disconnect
            </Button>
          </div>
        )}

        <div>
          <label className="text-[11px] text-[#778196] block mb-1">Azure Entra Redirect URI</label>
          <div className="flex gap-2">
            <input readOnly className={`${inputCls} font-mono text-xs`} value={redirectUri} />
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                navigator.clipboard?.writeText(redirectUri);
                toast.success('Redirect URI copied');
              }}
            >
              <Copy className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card variant="clean">
          <CardHead title="Schedule Teams Meeting" sub="Generate Teams link & send calendar invites to parents and counsellors" />
          <form onSubmit={handleSchedule} className="px-5 pb-5 space-y-3 text-xs">
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Link to Lead</label>
              <select
                className={inputCls}
                value={form.leadId}
                onChange={(e) => {
                  const id = e.target.value;
                  const lead = leads.find((l: any) => l.id === id);
                  setForm((f) => ({
                    ...f,
                    leadId: id,
                    parentEmails: lead?.email && !f.parentEmails ? lead.email : f.parentEmails,
                  }));
                }}
                data-testid="teams-lead-select"
              >
                <option value="">Select Lead (optional)…</option>
                {leads.slice(0, 200).map((l: any) => (
                  <option key={l.id} value={l.id}>
                    {l.name} — {l.company || l.phone}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Meeting Subject</label>
              <input
                required
                className={inputCls}
                value={form.subject}
                onChange={(e) => setForm((f) => ({ ...f, subject: e.target.value }))}
              />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-medium text-[#1C2433] mb-1">Date (IST)</label>
                <input
                  type="date"
                  required
                  className={inputCls}
                  value={form.date}
                  onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C2433] mb-1">Start</label>
                <input
                  type="time"
                  required
                  className={inputCls}
                  value={form.startTime}
                  onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))}
                />
              </div>
              <div>
                <label className="block font-medium text-[#1C2433] mb-1">End</label>
                <input
                  type="time"
                  required
                  className={inputCls}
                  value={form.endTime}
                  onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))}
                />
              </div>
            </div>
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Parent Email(s) (comma-separated)</label>
              <input
                className={inputCls}
                placeholder="parent@example.com"
                value={form.parentEmails}
                onChange={(e) => setForm((f) => ({ ...f, parentEmails: e.target.value }))}
              />
            </div>
            <div>
              <label className="block font-medium text-[#1C2433] mb-1">Counsellor Email(s) (comma-separated)</label>
              <input
                className={inputCls}
                placeholder="counsellor@startappguru.com"
                value={form.counsellorEmails}
                onChange={(e) => setForm((f) => ({ ...f, counsellorEmails: e.target.value }))}
              />
            </div>
            <Button type="submit" disabled={scheduling} data-testid="teams-schedule-submit">
              <Calendar className="w-4 h-4" />
              {scheduling ? 'Scheduling…' : 'Create Teams Meeting & Send Invites'}
            </Button>
          </form>
        </Card>

        <Card variant="clean">
          <CardHead title="Teams Meeting History" sub={`${(status?.meetings || []).length} scheduled meeting(s)`} />
          <div className="px-5 pb-5 max-h-80 overflow-y-auto divide-y divide-[#E1E5ED] text-xs">
            {(status?.meetings || []).length === 0 ? (
              <p className="py-8 text-center text-[#778196]">No Microsoft Teams meetings scheduled yet.</p>
            ) : (
              (status?.meetings || []).map((m: any) => (
                <div key={m.id} className="py-3 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1C2433]">{m.title}</span>
                    {String(m.location || '').startsWith('http') && (
                      <a
                        href={m.location}
                        target="_blank"
                        rel="noreferrer"
                        className="text-brand font-medium hover:underline inline-flex items-center gap-1"
                      >
                        Join Teams <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                  <p className="text-[#778196]">
                    {fmtDate(m.date)} · {m.time} IST · <Users className="w-3 h-3 inline" />{' '}
                    {Array.isArray(m.attendees) ? m.attendees.join(', ') : m.attendees || '—'}
                  </p>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </div>
  );
}
