'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';
import { PhoneCall, Clock, ArrowUpRight, Calendar } from 'lucide-react';
import {
  Modal,
  Badge,
  Card,
  CardHead,
  Segmented,
  CHART,
  fmtDate,
  inputCls,
} from '@/components/kit';
import {
  computeCallMetrics,
  computeHourlyCallAnalytics,
  deriveLiveCallerStatus,
  formatTalkDuration,
  getCallIstDate,
  parseUtcTimestamp,
  toIstDateKey,
} from '@/lib/callAnalytics';
import { isLeadOwnedByUser } from '@/lib/rbac';

interface Props {
  open: boolean;
  onClose: () => void;
  caller: any;
  allLeads: any[];
  allCalls: any[];
  employees: any[];
  reminders: any[];
}

export function AdminCallerDashboardModal({
  open,
  onClose,
  caller,
  allLeads,
  allCalls,
  employees,
  reminders,
}: Props) {
  const [dateFilter, setDateFilter] = useState<'Today' | 'Tomorrow' | 'Yesterday' | '7D' | '30D' | 'Custom'>('Today');
  const [customFrom, setCustomFrom] = useState(toIstDateKey(new Date()));
  const [customTo, setCustomTo] = useState(toIstDateKey(new Date()));

  const callerName = caller?.name || '';
  const callerDid = String(caller?.plivoNumber || caller?.assignedCallerId || '').replace(/\D/g, '').slice(-10);
  const callerLeads = useMemo(
    () =>
      caller
        ? allLeads.filter((l: any) => isLeadOwnedByUser(l, caller, employees))
        : [],
    [allLeads, caller, employees]
  );

  const callerCallsAll = useMemo(() => {
    if (!caller) return [];
    return allCalls
      .filter(
        (c: any) =>
          c.employeeId === caller.id ||
          c.agent === callerName ||
          (callerDid && String(c.callerId || '').replace(/\D/g, '').slice(-10) === callerDid)
      )
      .sort((a: any, b: any) => {
        const tA = parseUtcTimestamp(a.startTime || a.timestamp || a.createdAt || a.date)?.getTime() || 0;
        const tB = parseUtcTimestamp(b.startTime || b.timestamp || b.createdAt || b.date)?.getTime() || 0;
        return tB - tA;
      });
  }, [allCalls, caller, callerName, callerDid]);

  const filteredCalls = useMemo(() => {
    const todayIst = toIstDateKey(new Date());
    const tomIst = toIstDateKey(new Date(Date.now() + 86400_000));
    const yestIst = toIstDateKey(new Date(Date.now() - 86400_000));
    const d7Ist = toIstDateKey(new Date(Date.now() - 6 * 86400_000));
    const d30Ist = toIstDateKey(new Date(Date.now() - 29 * 86400_000));
    return callerCallsAll.filter((c: any) => {
      const dt = getCallIstDate(c);
      if (!dt) return false;
      if (dateFilter === 'Today') return dt === todayIst;
      if (dateFilter === 'Tomorrow') return dt === tomIst;
      if (dateFilter === 'Yesterday') return dt === yestIst;
      if (dateFilter === '7D') return dt >= d7Ist && dt <= todayIst;
      if (dateFilter === '30D') return dt >= d30Ist && dt <= todayIst;
      if (dateFilter === 'Custom') {
        if (customFrom && dt < customFrom) return false;
        if (customTo && dt > customTo) return false;
        return true;
      }
      return true;
    });
  }, [callerCallsAll, dateFilter, customFrom, customTo]);

  const liveStatus = useMemo(() => deriveLiveCallerStatus(callerCallsAll), [callerCallsAll]);
  const filteredMetrics = useMemo(() => computeCallMetrics(filteredCalls), [filteredCalls]);
  const hourlyBuckets = useMemo(() => computeHourlyCallAnalytics(filteredCalls), [filteredCalls]);

  const contactedCount = callerLeads.filter(
    (l: any) =>
      Boolean(l.lastCalled) ||
      !['New', 'Assigned'].includes(l.status) ||
      callerCallsAll.some((c: any) => c.leadId === l.id)
  ).length;
  const pendingCount = callerLeads.filter((l: any) => ['New', 'Assigned'].includes(l.status)).length;
  const todayIst = toIstDateKey(new Date());
  const followUpsDue = reminders.filter(
    (r: any) => !r.done && r.owner === callerName && (!r.due || r.due <= todayIst)
  ).length;

  if (!caller) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${callerName} — Individual Caller Dashboard`}
      description={`${caller.email || ''} · Live Plivo status, calling stats, hourly analytics & assigned leads`}
      wide
      testid="admin-caller-dashboard-modal"
    >
      <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1">
        {/* Live Calling Status Banner */}
        <div className="p-3 rounded-xl neu-surface flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2">
            <PhoneCall className="w-4 h-4 text-brand" />
            <span className="font-semibold text-[#1C2433]">Live Calling Status:</span>
            <Badge tone={liveStatus.tone}>{liveStatus.label}</Badge>
          </div>
          <div className="text-[#778196] flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>
              Last activity:{' '}
              {liveStatus.lastActivityAt
                ? `${fmtDate(toIstDateKey(liveStatus.lastActivityAt))} ${(parseUtcTimestamp(liveStatus.lastActivityAt) || new Date(liveStatus.lastActivityAt)).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' })} IST`
                : 'No calls yet'}
            </span>
          </div>
        </div>

        {/* Calling & Lead KPI Grid (matches selected date filter) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-2 text-xs">
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Total Attempts</p>
            <p className="text-base font-bold tabular-nums">{filteredMetrics.totalAttempts}</p>
            <p className="text-[10px] text-[#778196]">{dateFilter} filter · {filteredMetrics.uniqueLeadsContacted} leads</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Outbound</p>
            <p className="text-base font-bold tabular-nums text-[#1C2433]">{filteredMetrics.outboundCalls}</p>
            <p className="text-[10px] text-[#26A879]">{filteredMetrics.answeredOutboundCalls} ans · <span className="text-[#E7A23A]">{filteredMetrics.missedOutboundCalls} miss</span></p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Inbound</p>
            <p className="text-base font-bold tabular-nums text-[#1C2433]">{filteredMetrics.inboundCalls}</p>
            <p className="text-[10px] text-[#26A879]">{filteredMetrics.answeredInboundCalls} ans · <span className="text-[#E7A23A]">{filteredMetrics.missedInboundCalls} miss</span></p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Busy / Failed</p>
            <p className="text-base font-bold tabular-nums text-[#E15B63]">{filteredMetrics.busyCalls} / {filteredMetrics.failedCalls}</p>
            <p className="text-[10px] text-[#778196]">busy / failed</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Talk-Time</p>
            <p className="text-base font-bold tabular-nums">{formatTalkDuration(filteredMetrics.totalTalkSeconds)}</p>
            <p className="text-[10px] text-[#778196]">Avg {formatTalkDuration(filteredMetrics.avgTalkSeconds)}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Assigned Leads</p>
            <p className="text-base font-bold tabular-nums text-brand">{callerLeads.length}</p>
            <p className="text-[10px] text-[#778196]">{contactedCount} contacted · {pendingCount} pending · {followUpsDue} due</p>
          </div>
        </div>

        {/* Hourly Calling Analytics with Date Filter */}
        <Card variant="clean">
          <CardHead
            title="Hourly Calling Analytics (IST)"
            sub={`${filteredCalls.length} call(s) in selected window`}
            right={
              <div className="flex flex-wrap items-center gap-2">
                <Segmented
                  options={['Today', 'Tomorrow', 'Yesterday', '7D', '30D', 'Custom']}
                  value={dateFilter}
                  onChange={(v: any) => setDateFilter(v)}
                />
                {dateFilter === 'Custom' && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <Calendar className="w-3.5 h-3.5 text-[#778196]" />
                    <input type="date" className={`${inputCls} h-7 w-auto`} value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
                    <span>–</span>
                    <input type="date" className={`${inputCls} h-7 w-auto`} value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
                  </div>
                )}
              </div>
            }
          />
          <div className="px-4 pb-4 h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={hourlyBuckets}>
                <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                <XAxis dataKey="hourLabel" tick={CHART.axis} axisLine={false} tickLine={false} interval={2} />
                <YAxis tick={CHART.axis} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip contentStyle={CHART.tooltip as React.CSSProperties} />
                <Bar dataKey="answered" name="Answered" stackId="a" fill="#26A879" radius={[2, 2, 0, 0]} />
                <Bar dataKey="missed" name="Missed" stackId="a" fill="#E7A23A" radius={[2, 2, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>

        {/* Call Activity Timeline */}
        <Card variant="clean">
          <CardHead title="Call Activity Timeline" sub="Newest first (IST) with recording & lead links" />
          <div className="px-4 pb-4 max-h-60 overflow-auto divide-y divide-[#E1E5ED] text-xs">
            {filteredCalls.length === 0 ? (
              <p className="py-4 text-center text-[#778196]">No calls recorded for this date filter.</p>
            ) : (
              filteredCalls.map((c: any) => (
                <div key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {c.leadId ? (
                        <Link href={`/app/leads/${c.leadId}`} onClick={onClose} className="font-semibold text-brand hover:underline inline-flex items-center gap-0.5">
                          {c.contact || c.phone}
                          <ArrowUpRight className="w-3 h-3" />
                        </Link>
                      ) : (
                        <span className="font-semibold text-[#1C2433]">{c.contact || c.phone}</span>
                      )}
                      <Badge tone={c.direction === 'Inbound' ? 'info' : 'neutral'}>{c.direction || 'Outbound'}</Badge>
                      <Badge>{c.technicalResult || 'Connected'}</Badge>
                      {c.disposition && <Badge tone="neutral">{c.disposition}</Badge>}
                    </div>
                    <p className="text-[11px] text-[#778196]">
                      {c.phone} · {fmtDate(getCallIstDate(c))}{' '}
                      {c.startTime && (parseUtcTimestamp(c.startTime) || new Date(c.startTime)).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' }) + ' IST'}
                      {c.followUp ? ` · Follow-up: ${fmtDate(c.followUp)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-medium tabular-nums">{formatTalkDuration(c.duration || 0)}</span>
                    {c.recordingUrl && String(c.recordingStatus || '').toLowerCase() === 'available' ? (
                      <audio controls preload="none" src={c.recordingUrl} className="h-7 w-44" />
                    ) : (
                      <span className="text-[11px] text-[#778196]">{c.recordingStatus || 'Not Available'}</span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>

        {/* Assigned Leads List */}
        <Card variant="clean">
          <CardHead title={`Assigned Leads (${callerLeads.length})`} sub="Click any lead to open full profile & call history" />
          <div className="px-4 pb-4 max-h-52 overflow-auto divide-y divide-[#E1E5ED] text-xs">
            {callerLeads.length === 0 ? (
              <p className="py-4 text-center text-[#778196]">No leads currently assigned to {callerName}.</p>
            ) : (
              callerLeads.map((l: any) => (
                <div key={l.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <Link href={`/app/leads/${l.id}`} onClick={onClose} className="font-semibold text-[#1C2433] hover:text-brand inline-flex items-center gap-1">
                      {l.name}
                      <ArrowUpRight className="w-3 h-3" />
                    </Link>
                    <p className="text-[11px] text-[#778196] truncate">{l.company} · {l.phone || 'No phone'}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Badge>{l.status}</Badge>
                    {l.lastCalled && <span className="text-[11px] text-[#778196]">Called {fmtDate(l.lastCalled)}</span>}
                  </div>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>
    </Modal>
  );
}
