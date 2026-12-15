'use client';

import React, { useMemo, useState } from 'react';
import Link from 'next/link';
import {
  Target,
  Clock,
  CheckCircle2,
  AlertTriangle,
  Download,
  PhoneCall,
  CalendarClock,
  ArrowUpRight,
} from 'lucide-react';
import {
  computeDailyPerformanceTargetSummary,
  DateFilterPreset,
  filterCallsByDateBounds,
  formatTalkDuration,
  resolveDateFilterBounds,
  toIstDateKey,
} from '@/lib/callAnalytics';
import { Avatar, Badge, Button, Card, CardHead, cn } from './kit';

export function CallerDailyPerformanceCard({
  calls,
  reminders,
}: {
  calls: any[];
  reminders: any[];
}) {
  const todayBounds = useMemo(() => resolveDateFilterBounds('today'), []);
  const todayCalls = useMemo(() => filterCallsByDateBounds(calls || [], todayBounds), [calls, todayBounds]);
  const summary = useMemo(
    () => computeDailyPerformanceTargetSummary(todayCalls, reminders),
    [todayCalls, reminders]
  );

  const notifications: Array<{ tone: 'success' | 'warning' | 'danger'; title: string; body: string; href?: string }> = [];
  if (summary.targetAchieved) {
    notifications.push({
      tone: 'success',
      title: 'Daily Performance Targets Achieved!',
      body: `You completed ${summary.talkMinutes} min of connected talk time and ${summary.qualifyingCalls} qualifying calls (>90s) today.`,
    });
  } else {
    notifications.push({
      tone: 'warning',
      title: 'Daily Targets In Progress',
      body: `Remaining today: ${summary.remainingTalkMinutes} min talk time and ${summary.remainingQualifyingCalls} qualifying call(s) (>90s).`,
      href: '/app/telecalling',
    });
  }
  if (summary.followUpsOverdue > 0) {
    notifications.push({
      tone: 'danger',
      title: `${summary.followUpsOverdue} Overdue Follow-up(s)`,
      body: 'Complete or reschedule overdue follow-ups to stay on track.',
      href: '/app/reminders',
    });
  }
  if (summary.pendingCrmUpdates > 0) {
    notifications.push({
      tone: 'warning',
      title: `${summary.pendingCrmUpdates} Call(s) Need Outcome Update`,
      body: 'Save disposition, notes, and next follow-up date for recent calls.',
      href: '/app/telecalling',
    });
  }

  return (
    <Card variant="clean" data-testid="caller-daily-performance">
      <CardHead
        title="Daily Performance Targets (IST)"
        sub={`${todayBounds.label} · Resets automatically at midnight IST · Qualifying calls > 90s`}
        right={
          <Badge tone={summary.targetAchieved ? 'success' : summary.overallAchievementPct >= 60 ? 'warning' : 'danger'}>
            {summary.targetAchieved ? 'Targets Achieved' : `${summary.overallAchievementPct}% of Daily Goal`}
          </Badge>
        }
      />
      <div className="px-4 sm:px-5 py-4 space-y-4">
        {/* Progress Bars */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E1E5ED]">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-semibold text-[#1C2433] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-brand" />
                Connected Talk Time Target
              </span>
              <span className="font-bold tabular-nums text-[#1C2433]" data-testid="caller-talk-target-text">
                {summary.talkMinutes} / {summary.talkTargetMinutes} min
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-[#E1E5ED] overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  summary.talkPct >= 100 ? 'bg-[#26A879]' : 'bg-brand'
                )}
                style={{ width: `${summary.talkPct}%` }}
              />
            </div>
            <p className="text-[11px] text-[#778196] mt-1.5 flex justify-between">
              <span>{summary.talkPct}% complete</span>
              <span>
                {summary.remainingTalkMinutes > 0
                  ? `Remaining: ${summary.remainingTalkMinutes} min`
                  : '120 min target met'}
              </span>
            </p>
          </div>

          <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E1E5ED]">
            <div className="flex items-center justify-between text-xs mb-1.5">
              <span className="font-semibold text-[#1C2433] flex items-center gap-1.5">
                <Target className="w-3.5 h-3.5 text-[#26A879]" />
                Qualifying Connected Calls (&gt;90s)
              </span>
              <span className="font-bold tabular-nums text-[#1C2433]" data-testid="caller-qualifying-target-text">
                {summary.qualifyingCalls} / {summary.qualifyingTarget}
              </span>
            </div>
            <div className="h-2.5 rounded-full bg-[#E1E5ED] overflow-hidden">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  summary.qualifyingPct >= 100 ? 'bg-[#26A879]' : 'bg-[#0EA5E9]'
                )}
                style={{ width: `${summary.qualifyingPct}%` }}
              />
            </div>
            <p className="text-[11px] text-[#778196] mt-1.5 flex justify-between">
              <span>{summary.qualifyingPct}% complete · ≤90s: {summary.nonQualifyingConnectedCalls}</span>
              <span>
                {summary.remainingQualifyingCalls > 0
                  ? `Remaining: ${summary.remainingQualifyingCalls} calls`
                  : '45 call target met'}
              </span>
            </p>
          </div>
        </div>

        {/* Detailed Breakdown Tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">≤90s Connected</p>
            <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5">{summary.nonQualifyingConnectedCalls}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Outbound</p>
            <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{summary.outboundCalls}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Inbound</p>
            <p className="text-base font-bold tabular-nums text-[#0EA5E9] mt-0.5">{summary.inboundCalls}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Missed</p>
            <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5">{summary.missedCalls}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Failed / Busy</p>
            <p className="text-base font-bold tabular-nums text-[#E15B63] mt-0.5">
              {summary.failedCalls + summary.busyCalls}
            </p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Follow-ups Done</p>
            <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5">{summary.followUpsCompleted}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase tracking-wider text-[#778196]">Follow-ups Pending</p>
            <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{summary.followUpsPending}</p>
          </div>
        </div>

        {/* Target & CRM Update Notifications */}
        <div className="space-y-2" data-testid="caller-target-notifications">
          {notifications.map((n, idx) => (
            <div
              key={idx}
              className={cn(
                'px-3.5 py-2.5 rounded-xl border text-xs flex items-center justify-between gap-3',
                n.tone === 'success'
                  ? 'bg-[#26A879]/10 border-[#26A879]/30 text-[#1d855f]'
                  : n.tone === 'danger'
                    ? 'bg-[#E15B63]/10 border-[#E15B63]/30 text-[#bf3f47]'
                    : 'bg-[#E7A23A]/10 border-[#E7A23A]/30 text-[#9a6314]'
              )}
            >
              <div className="flex items-center gap-2 min-w-0">
                {n.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                ) : n.tone === 'danger' ? (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                ) : (
                  <CalendarClock className="w-4 h-4 shrink-0" />
                )}
                <div className="min-w-0">
                  <span className="font-semibold">{n.title}: </span>
                  <span>{n.body}</span>
                </div>
              </div>
              {n.href && (
                <Link href={n.href} className="font-semibold underline shrink-0">
                  Open
                </Link>
              )}
            </div>
          ))}
        </div>
      </div>
    </Card>
  );
}

export function AdminDailyPerformanceSection({
  employees,
  calls,
  reminders,
  companyFilter,
  onInspectCaller,
}: {
  employees: any[];
  calls: any[];
  reminders: any[];
  companyFilter: string;
  onInspectCaller: (caller: any) => void;
}) {
  const [preset, setPreset] = useState<DateFilterPreset>('today');
  const [customStart, setCustomStart] = useState(() => toIstDateKey(new Date()));
  const [customEnd, setCustomEnd] = useState(() => toIstDateKey(new Date()));

  const bounds = useMemo(
    () => resolveDateFilterBounds(preset, customStart, customEnd),
    [preset, customStart, customEnd]
  );

  const filteredCalls = useMemo(() => filterCallsByDateBounds(calls || [], bounds), [calls, bounds]);

  const callers = useMemo(() => {
    return (employees || []).filter((e: any) => {
      const isC = e.role === 'Caller' || String(e.email || '').toLowerCase().startsWith('caller');
      if (!isC) return false;
      if (companyFilter === 'BrainNeti' || companyFilter === 'StartAppGuru') {
        return String(e.operationalCompany || '').toLowerCase() === companyFilter.toLowerCase();
      }
      return true;
    });
  }, [employees, companyFilter]);

  const rows = useMemo(() => {
    return callers.map((caller: any) => {
      const callerCalls = filteredCalls.filter(
        (c: any) =>
          c.employeeId === caller.id ||
          c.employeeId === caller.userId ||
          c.agent === caller.name ||
          (caller.plivoNumber && c.callerNumber === caller.plivoNumber)
      );
      const callerReminders = (reminders || []).filter(
        (r: any) => r.owner === caller.name || r.assignee === caller.name
      );
      const summary = computeDailyPerformanceTargetSummary(callerCalls, callerReminders);
      return {
        caller,
        summary,
      };
    });
  }, [callers, filteredCalls, reminders]);

  const exportCsv = () => {
    const headers = [
      'Caller',
      'Company',
      'Period',
      'Talk Time (Min)',
      'Target Talk (Min)',
      'Qualifying Calls (>90s)',
      'Target Qualifying Calls',
      'Calls <=90s',
      'Outbound',
      'Inbound',
      'Missed Out',
      'Missed In',
      'Failed',
      'Follow-ups Done',
      'Follow-ups Pending',
      'Pending CRM Updates',
      'Achievement %',
      'Target Status',
    ];
    const csvRows = [
      headers.join(','),
      ...rows.map(({ caller, summary }) =>
        [
          `"${caller.name}"`,
          `"${caller.operationalCompany || 'Unmapped'}"`,
          `"${bounds.label}"`,
          summary.talkMinutes,
          summary.talkTargetMinutes,
          summary.qualifyingCalls,
          summary.qualifyingTarget,
          summary.nonQualifyingConnectedCalls,
          summary.outboundCalls,
          summary.inboundCalls,
          summary.missedOutboundCalls,
          summary.missedInboundCalls,
          summary.failedCalls,
          summary.followUpsCompleted,
          summary.followUpsPending,
          summary.pendingCrmUpdates,
          summary.overallAchievementPct,
          summary.targetAchieved ? 'Achieved' : 'Below Target',
        ].join(',')
      ),
    ];
    const blob = new Blob([csvRows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `daily-caller-performance-${bounds.startIst}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const behindCount = rows.filter((r) => !r.summary.targetAchieved).length;

  return (
    <Card variant="clean" data-testid="admin-daily-performance">
      <CardHead
        title="Daily Caller Performance Targets (120m Talk · 45 Calls >90s)"
        sub={`${bounds.label} · ${behindCount} caller(s) below target`}
        right={
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter daily performance by date"
              data-testid="daily-perf-date-filter"
              value={preset}
              onChange={(e) => setPreset(e.target.value as DateFilterPreset)}
              className="h-8 rounded-lg neu-inset px-2.5 text-xs font-medium text-[#1C2433] outline-none"
            >
              <option value="today">Today</option>
              <option value="yesterday">Yesterday</option>
              <option value="this_week">This Week</option>
              <option value="this_month">This Month</option>
              <option value="custom">Custom Date Range</option>
            </select>
            {preset === 'custom' && (
              <div className="flex items-center gap-1.5">
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-8 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                />
                <span className="text-[11px] text-[#778196]">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-8 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                />
              </div>
            )}
            <Button size="sm" variant="secondary" onClick={exportCsv} data-testid="daily-performance-export-btn">
              <Download className="w-3.5 h-3.5" />
              Export Report
            </Button>
          </div>
        }
      />

      <div className="p-4 overflow-x-auto">
        <table className="w-full min-w-[960px] text-xs text-left border-collapse" data-testid="admin-daily-performance-table">
          <thead className="bg-[#F4F6FA] text-[#5B6478] uppercase text-[10px] font-semibold tracking-wider border-b border-[#E1E5ED]">
            <tr>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Caller</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Talk Time (120m)</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Qualifying (&gt;90s / 45)</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">≤90s Calls</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Out / In</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Miss Out / In</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Follow-ups (Done/Pend)</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Pending Updates</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap">Target %</th>
              <th className="px-3.5 py-2.5 whitespace-nowrap text-right">Report</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E1E5ED]/80 bg-white">
            {rows.map(({ caller, summary }) => (
              <tr key={caller.id} className="hover:bg-[#F8FAFC] transition-colors">
                <td className="px-3.5 py-3 whitespace-nowrap">
                  <div className="flex items-center gap-2">
                    <Avatar name={caller.name} size={28} />
                    <div>
                      <p className="font-semibold text-[#1C2433]">{caller.name}</p>
                      <p className="text-[10px] text-[#778196]">{caller.operationalCompany || 'Unmapped'}</p>
                    </div>
                  </div>
                </td>
                <td className="px-3.5 py-3 whitespace-nowrap">
                  <div className="w-32">
                    <div className="flex justify-between tabular-nums text-[11px] font-medium mb-1">
                      <span>{formatTalkDuration(summary.totalTalkSeconds)}</span>
                      <span className="text-[#778196]">{summary.talkPct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#E1E5ED] overflow-hidden">
                      <div
                        className={cn('h-full rounded-full', summary.talkPct >= 100 ? 'bg-[#26A879]' : 'bg-brand')}
                        style={{ width: `${summary.talkPct}%` }}
                      />
                    </div>
                  </div>
                </td>
                <td className="px-3.5 py-3 whitespace-nowrap">
                  <div className="w-28">
                    <div className="flex justify-between tabular-nums text-[11px] font-medium mb-1">
                      <span>{summary.qualifyingCalls} / 45</span>
                      <span className="text-[#778196]">{summary.qualifyingPct}%</span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#E1E5ED] overflow-hidden">
                      <div
                        className={cn('h-full rounded-full', summary.qualifyingPct >= 100 ? 'bg-[#26A879]' : 'bg-[#0EA5E9]')}
                        style={{ width: `${summary.qualifyingPct}%` }}
                      />
                    </div>
                  </div>
                </td>
                <td className="px-3.5 py-3 tabular-nums text-[#E7A23A] font-medium whitespace-nowrap">
                  {summary.nonQualifyingConnectedCalls}
                </td>
                <td className="px-3.5 py-3 tabular-nums whitespace-nowrap">
                  {summary.outboundCalls} / <span className="text-[#0EA5E9]">{summary.inboundCalls}</span>
                </td>
                <td className="px-3.5 py-3 tabular-nums whitespace-nowrap">
                  <span className="text-[#E7A23A]">{summary.missedOutboundCalls}</span> /{' '}
                  <span className="text-[#E15B63]">{summary.missedInboundCalls}</span>
                </td>
                <td className="px-3.5 py-3 tabular-nums whitespace-nowrap">
                  <span className="text-[#26A879] font-medium">{summary.followUpsCompleted}</span> /{' '}
                  <span className="text-[#1C2433]">{summary.followUpsPending}</span>
                </td>
                <td className="px-3.5 py-3 tabular-nums whitespace-nowrap">
                  <Badge tone={summary.pendingCrmUpdates > 0 ? 'warning' : 'success'}>
                    {summary.pendingCrmUpdates}
                  </Badge>
                </td>
                <td className="px-3.5 py-3 whitespace-nowrap">
                  <Badge tone={summary.targetAchieved ? 'success' : summary.overallAchievementPct >= 60 ? 'warning' : 'danger'}>
                    {summary.overallAchievementPct}% {summary.targetAchieved ? '· Met' : '· Behind'}
                  </Badge>
                </td>
                <td className="px-3.5 py-3 text-right whitespace-nowrap">
                  <button
                    type="button"
                    onClick={() => onInspectCaller(caller)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-brand hover:underline"
                    data-testid={`daily-perf-inspect-${caller.id}`}
                  >
                    Details <ArrowUpRight className="w-3.5 h-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}
