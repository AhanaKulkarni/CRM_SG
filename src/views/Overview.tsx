'use client';

import React, { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { motion } from 'framer-motion';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  BarChart,
  Bar,
} from 'recharts';
import {
  Target,
  Users,
  TrendingUp,
  IndianRupee,
  FileClock,
  Briefcase,
  CheckCircle2,
  CalendarClock,
  ArrowUpRight,
  Plus,
  PhoneCall,
  Bell,
  Play,
  X,
} from 'lucide-react';
import { useStore, matchesWorkspaceScope } from '@/lib/store';
import {
  computeCallMetrics,
  computeCallerWiseAnalytics,
  computeDailyCallBreakdown,
  computeHourlyCallAnalytics,
  DateFilterPreset,
  deduplicateCalls,
  deriveLiveCallerStatus,
  filterCallsByDateBounds,
  formatIstDateOnly,
  formatIstTimeOnly,
  formatTalkDuration,
  getConnectedTalkSeconds,
  resolveDateFilterBounds,
  toIstDateKey,
} from '@/lib/callAnalytics';
import { AdminCallerDashboardModal } from '@/components/AdminCallerDashboardModal';
import { CallerAttendanceSection } from '@/components/CallerAttendanceSection';
import { CompanyLeadsModal } from '@/components/CompanyLeadsModal';
import { CallerDailyPerformanceCard, AdminDailyPerformanceSection } from '@/components/DailyPerformanceSection';
import { getLeadCategory } from '@/lib/leadImport';
import { isLeadOwnedByUser } from '@/lib/rbac';
import {
  Card,
  CardHead,
  PageHeader,
  Stat,
  Segmented,
  Avatar,
  Badge,
  inr,
  ago,
  fmtDate,
  invTotal,
  CHART,
  Button,
  Empty,
  cn,
} from '@/components/kit';

const RANGES: Record<string, number> = { '7D': 7, '30D': 30, '90D': 12, '12M': 12 };
export const SOURCE_COLORS = ['#1D4ED8', '#0EA5E9', '#26A879', '#E7A23A', '#0EA5E9', '#EC4899', '#778196'];

export default function OverviewView() {
  const store = useStore();
  const { state } = store;
  const [range, setRange] = useState('12M');
  const [companyFilter, setCompanyFilter] = useState<'ALL' | 'BrainNeti' | 'StartAppGuru' | 'UNMAPPED'>(() =>
    store.workspace === 'BrainNeti' || store.workspace === 'StartAppGuru' ? store.workspace : 'ALL'
  );
  useEffect(() => {
    if (store.workspace && (store.workspace === 'ALL' || store.workspace === 'BrainNeti' || store.workspace === 'StartAppGuru')) {
      setCompanyFilter(store.workspace);
    }
  }, [store.workspace]);
  const [selectedCaller, setSelectedCaller] = useState<string>('ALL');
  const [callDatePreset, setCallDatePreset] = useState<DateFilterPreset>('today');
  const [callCustomStart, setCallCustomStart] = useState<string>(() => toIstDateKey(new Date()));
  const [callCustomEnd, setCallCustomEnd] = useState<string>(() => toIstDateKey(new Date()));
  const [activeCallerModal, setActiveCallerModal] = useState<any | null>(null);
  const [activeCategoryModal, setActiveCategoryModal] = useState<string | null>(null);
  const [activeRecordingCall, setActiveRecordingCall] = useState<any | null>(null);
  const [retryingRecordingId, setRetryingRecordingId] = useState<string | null>(null);

  const handleRetryRecording = async (callId: string) => {
    if (!callId || retryingRecordingId) return;
    setRetryingRecordingId(callId);
    try {
      const res = await fetch('/api/plivo/recordings/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ callId }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.status === 'Available') {
        toast.success('Recording recovered and ready to play');
      } else {
        toast.info(`Recording status: ${data.status || 'Not Available'}`);
      }
      await store.refresh();
    } catch {
      toast.error('Recording retry failed — please try again');
    } finally {
      setRetryingRecordingId(null);
    }
  };

  const isCaller = state.session?.role === 'Caller';
  const currentUserName = state.session?.name || '';

  const employees = state.employees || [];
  const rawLeads = state.leads || [];
  const callerCompanyOwners = useMemo(() => {
    const set = new Set<string>();
    if (companyFilter === 'ALL' || companyFilter === 'UNMAPPED') return set;
    for (const e of employees) {
      if (String(e?.operationalCompany || '').toLowerCase() === companyFilter.toLowerCase()) {
        if (e.name) set.add(e.name);
      }
    }
    return set;
  }, [employees, companyFilter]);

  const leads = useMemo(() => {
    if (isCaller) return rawLeads.filter((l: any) => l.owner === currentUserName || isLeadOwnedByUser(l, state.session, employees));
    if (companyFilter === 'ALL') return rawLeads;
    if (companyFilter === 'UNMAPPED') return rawLeads.filter((l: any) => !l.operationalCompany);
    return rawLeads.filter((l: any) => matchesWorkspaceScope(l, companyFilter, employees));
  }, [rawLeads, isCaller, currentUserName, state.session, employees, companyFilter]);

  const unmappedLeadsCount = useMemo(
    () => rawLeads.filter((l: any) => !l.operationalCompany).length,
    [rawLeads]
  );

  const customers = state.customers || [];
  const invoices = state.invoices || [];
  const rawTasks = state.tasks || [];
  const rawEvents = state.events || [];
  const rawActivity = state.activity || [];
  const rawCalls = state.calls || [];
  const calls = useMemo(() => {
    if (isCaller) {
      return rawCalls.filter((c: any) => c.employeeId === state.session?.id || c.agent === currentUserName);
    }
    if (companyFilter === 'ALL') return rawCalls;
    if (companyFilter === 'UNMAPPED') return rawCalls.filter((c: any) => !c.operationalCompany);
    return rawCalls.filter((c: any) => matchesWorkspaceScope(c, companyFilter, employees));
  }, [rawCalls, isCaller, state.session?.id, currentUserName, companyFilter, employees]);

  const tasks = useMemo(() => {
    if (isCaller || companyFilter === 'ALL' || companyFilter === 'UNMAPPED') return rawTasks;
    const leadIds = new Set(leads.map((l: any) => l.id));
    return rawTasks.filter((t: any) => (t.leadId ? leadIds.has(t.leadId) : matchesWorkspaceScope(t, companyFilter, employees)));
  }, [rawTasks, isCaller, companyFilter, leads, employees]);

  const events = useMemo(() => {
    if (isCaller || companyFilter === 'ALL' || companyFilter === 'UNMAPPED') return rawEvents;
    const leadIds = new Set(leads.map((l: any) => l.id));
    return rawEvents.filter((e: any) => (e.leadId ? leadIds.has(e.leadId) : matchesWorkspaceScope(e, companyFilter, employees)));
  }, [rawEvents, isCaller, companyFilter, leads, employees]);

  const activity = useMemo(() => {
    if (isCaller || companyFilter === 'ALL' || companyFilter === 'UNMAPPED') return rawActivity;
    const leadIds = new Set(leads.map((l: any) => l.id));
    return rawActivity.filter((a: any) => (a.leadId ? leadIds.has(a.leadId) : matchesWorkspaceScope(a, companyFilter, employees)));
  }, [rawActivity, isCaller, companyFilter, leads, employees]);

  const notifications = state.notifications || [];
  const rawReminders = state.reminders || [];
  const reminders = useMemo(() => {
    if (isCaller || companyFilter === 'ALL' || companyFilter === 'UNMAPPED') return rawReminders;
    const leadIds = new Set(leads.map((l: any) => l.id));
    return rawReminders.filter((r: any) => (r.leadId ? leadIds.has(r.leadId) : matchesWorkspaceScope(r, companyFilter, employees)));
  }, [rawReminders, isCaller, companyFilter, leads, employees]);

  // Computed metrics strictly from real database records
  const totalLeads = leads.length;
  const assignedLeadsCount = leads.filter((l: any) => Boolean(l.owner)).length;
  const unassignedLeadsCount = leads.filter((l: any) => !l.owner).length;
  const contactedLeadsCount = leads.filter(
    (l: any) =>
      Boolean(l.lastCalled) ||
      !['New', 'Assigned'].includes(l.status) ||
      calls.some((c: any) => c.leadId === l.id || c.contact === l.name)
  ).length;
  const pendingLeadsCount = leads.filter((l: any) => ['New', 'Assigned'].includes(l.status)).length;
  const wonLeads = leads.filter((l: any) => ['Won', 'Converted'].includes(l.status)).length;
  const activeCustomers = customers.filter((c: any) => c.status === 'Active').length;
  const convRate = totalLeads > 0 ? ((wonLeads / totalLeads) * 100).toFixed(1) + '%' : '0.0%';

  const paidInvoices = invoices.filter((i: any) => i.status === 'Paid');
  const pendingInvoices = invoices.filter((i: any) => i.status === 'Pending');
  const pipelineValue = leads.reduce((a: number, l: any) => a + Number(l.value || 0), 0);
  const revenueTotal = paidInvoices.reduce((a: number, i: any) => a + invTotal(i), 0);

  const callerEmployees = employees.filter(
    (e: any) => e.role === 'Caller' || String(e.email || '').toLowerCase().startsWith('caller')
  );
  const activeEmployees = callerEmployees.filter((e: any) => e.status === 'Active').length;
  const completedTasks = tasks.filter((t: any) => ['Done', 'Completed'].includes(t.status)).length;
  const taskCompRate = tasks.length > 0 ? Math.round((completedTasks / tasks.length) * 100) + '%' : '0%';

  const todayIso = toIstDateKey(new Date());
  const next7DaysIso = toIstDateKey(new Date(Date.now() + 7 * 864e5));
  const upcomingMeetings = events.filter((e: any) => e.date >= todayIso && e.date <= next7DaysIso);

  const callDateBounds = useMemo(
    () => resolveDateFilterBounds(callDatePreset, callCustomStart, callCustomEnd),
    [callDatePreset, callCustomStart, callCustomEnd]
  );
  const dateFilteredCalls = useMemo(
    () => filterCallsByDateBounds(calls, callDateBounds),
    [calls, callDateBounds]
  );
  const visibleCalls = useMemo(
    () =>
      selectedCaller === 'ALL'
        ? dateFilteredCalls
        : dateFilteredCalls.filter((c: any) => String(c.agent || '').trim() === selectedCaller),
    [dateFilteredCalls, selectedCaller]
  );
  const callMetrics = useMemo(() => computeCallMetrics(visibleCalls), [visibleCalls]);
  const allTimeMetrics = useMemo(() => computeCallMetrics(deduplicateCalls(calls)), [calls]);
  const callerNames = useMemo(
    () =>
      employees
        .filter((e: any) => e.role === 'Caller' || String(e.email || '').toLowerCase().startsWith('caller'))
        .map((e: any) => e.name)
        .filter(Boolean),
    [employees]
  );
  const callerAnalytics = useMemo(
    () => computeCallerWiseAnalytics(dateFilteredCalls, callerNames),
    [dateFilteredCalls, callerNames]
  );
  const displayedCallerAnalytics = useMemo(
    () =>
      selectedCaller === 'ALL'
        ? callerAnalytics
        : callerAnalytics.filter((ca) => ca.callerName === selectedCaller),
    [callerAnalytics, selectedCaller]
  );
  const hourlyCallBuckets = useMemo(() => computeHourlyCallAnalytics(visibleCalls), [visibleCalls]);
  const dailyCallBuckets = useMemo(
    () => (callDateBounds.isMultiDay ? computeDailyCallBreakdown(visibleCalls) : []),
    [visibleCalls, callDateBounds.isMultiDay]
  );
  const callsToday = allTimeMetrics.callsToday;
  const followUpsDueCount = useMemo(() => {
    const remDue = reminders.filter(
      (r: any) => !r.done && (!isCaller || r.owner === currentUserName) && (!r.due || r.due <= todayIso)
    ).length;
    const callDue = calls.filter((c: any) => Boolean(c.followUp) && c.followUp <= todayIso).length;
    return remDue + callDue;
  }, [reminders, calls, isCaller, currentUserName, todayIso]);

  const categoryBreakdown = useMemo(() => {
    const map: Record<string, { total: number; assigned: number; unassigned: number }> = {};
    for (const l of leads) {
      const cat = getLeadCategory(l);
      if (!map[cat]) map[cat] = { total: 0, assigned: 0, unassigned: 0 };
      map[cat].total++;
      if (l.owner) map[cat].assigned++;
      else map[cat].unassigned++;
    }
    return Object.entries(map).sort((a, b) => b[1].total - a[1].total);
  }, [leads]);

  const callerLeadAllocations = useMemo(() => {
    const map: Record<string, number> = {};
    for (const e of employees) {
      if (e.name) map[e.name] = 0;
    }
    for (const l of leads) {
      const key = l.owner || 'Unassigned';
      map[key] = (map[key] || 0) + 1;
    }
    return Object.entries(map);
  }, [employees, leads]);

  // Revenue / Pipeline chart data from real records
  const revenueData = useMemo(() => {
    const n = RANGES[range] || 12;
    return Array.from({ length: n }, (_, i) => {
      const d = new Date();
      let label;
      if (range === '12M') {
        d.setMonth(d.getMonth() - (n - 1 - i));
        label = d.toLocaleString('en-IN', { month: 'short' });
      } else if (range === '90D') {
        d.setDate(d.getDate() - (n - 1 - i) * 7);
        label = `W${i + 1}`;
      } else {
        d.setDate(d.getDate() - (n - 1 - i));
        label = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
      }

      const monthPrefix = d.toISOString().slice(0, 7);
      const periodPaid = paidInvoices
        .filter((iv: any) => (iv.paidOn || iv.issue || '').startsWith(monthPrefix))
        .reduce((sum: number, iv: any) => sum + invTotal(iv), 0);

      return {
        label,
        revenue: periodPaid,
        target: periodPaid > 0 ? Math.round(periodPaid * 1.15) : 0,
      };
    });
  }, [range, paidInvoices]);

  const funnel = [
    ['Leads', totalLeads],
    [
      'Contacted',
      leads.filter((l: any) =>
        ['Contacted', 'Interested', 'Follow-up Scheduled', 'Qualified', 'Proposal', 'Negotiation', 'Won', 'Converted'].includes(l.status)
      ).length,
    ],
    [
      'Qualified',
      leads.filter((l: any) => ['Qualified', 'Proposal', 'Negotiation', 'Won', 'Converted'].includes(l.status)).length,
    ],
    [
      'Proposal / Negotiation',
      leads.filter((l: any) => ['Proposal', 'Negotiation', 'Won', 'Converted'].includes(l.status)).length,
    ],
    ['Won / Converted', wonLeads],
  ];

  const sources = useMemo(() => {
    const map: Record<string, number> = {};
    leads.forEach((l: any) => {
      const s = l.source || 'Website';
      map[s] = (map[s] || 0) + 1;
    });
    return Object.entries(map).map(([name, value]) => ({ name, value }));
  }, [leads]);

  const userName = (state.session?.name || 'Admin').split(' ')[0];
  const greeting = new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 17 ? 'afternoon' : 'evening';

  if (isCaller) {
    const myRecordingsCount = calls.filter((c: any) => Boolean(c.recordingUrl)).length;
    return (
      <div className="space-y-5" data-testid="caller-dashboard">
        <PageHeader
          title={`Good ${greeting}, ${userName}`}
          subtitle="Your assigned leads, follow-ups due, calls, recordings and connected talk-time."
          actions={
            <>
              <Link href="/app/leads">
                <Button variant="secondary">My Leads ({totalLeads})</Button>
              </Link>
              <Link href="/app/telecalling">
                <Button>
                  <PhoneCall className="w-4 h-4" />
                  Dialer
                </Button>
              </Link>
            </>
          }
        />

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 stagger">
          <Stat
            testid="caller-stat-assigned"
            label="Assigned Leads"
            value={totalLeads.toString()}
            hint="exclusively assigned to you"
            icon={Target}
          />
          <Stat
            testid="caller-stat-contacted"
            label="Leads Contacted"
            value={contactedLeadsCount.toString()}
            hint={`${wonLeads} converted`}
            icon={CheckCircle2}
          />
          <Stat
            testid="caller-stat-pending"
            label="Pending Leads"
            value={pendingLeadsCount.toString()}
            hint="awaiting first/next dial"
            icon={FileClock}
          />
          <Stat
            testid="caller-stat-followups"
            label="Follow-ups Due"
            value={followUpsDueCount.toString()}
            hint="due today or overdue"
            icon={CalendarClock}
          />
        </div>

        <Card variant="clean" data-testid="caller-call-analytics">
          <CardHead
            title="My Calls, Recordings & Talk-Time (IST)"
            sub={`${callsToday} calls today · ${myRecordingsCount} recording(s) available`}
          />
          <div className="px-5 pb-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Total Calls</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{callMetrics.totalAttempts}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Connected</p>
              <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5">{callMetrics.connectedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Missed</p>
              <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5">{callMetrics.missedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Busy</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{callMetrics.busyCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Failed</p>
              <p className="text-base font-bold tabular-nums text-[#E15B63] mt-0.5">{callMetrics.failedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Talk-Time</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">
                {formatTalkDuration(callMetrics.totalTalkSeconds)}
              </p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Recordings</p>
              <p className="text-base font-bold tabular-nums text-brand mt-0.5">{myRecordingsCount}</p>
            </div>
          </div>
        </Card>

        <CallerDailyPerformanceCard calls={calls} reminders={reminders} />
      </div>
    );
  }

  return (
    <div className="space-y-4" data-testid="overview-root" data-workspace={companyFilter}>
      {/* Distinct Company Workspace Identity Banner */}
      <div
        data-testid="workspace-identity-banner"
        className={cn(
          'rounded-2xl px-4 py-3 border flex flex-wrap items-center justify-between gap-3 transition-colors',
          companyFilter === 'BrainNeti'
            ? 'bg-gradient-to-r from-[#0F766E]/12 via-[#14B8A6]/8 to-white border-[#0F766E]/25'
            : companyFilter === 'StartAppGuru'
              ? 'bg-gradient-to-r from-[#1D4ED8]/12 via-[#0EA5E9]/8 to-white border-[#1D4ED8]/25'
              : 'bg-gradient-to-r from-[#171C2C]/8 via-[#EEF1F6] to-white border-[#E1E5ED]'
        )}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className="w-9 h-9 rounded-xl text-white text-sm font-bold flex items-center justify-center shrink-0 shadow-sm"
            style={{
              background:
                companyFilter === 'BrainNeti'
                  ? '#0F766E'
                  : companyFilter === 'StartAppGuru'
                    ? '#1D4ED8'
                    : '#171C2C',
            }}
          >
            {companyFilter === 'BrainNeti' ? 'BN' : companyFilter === 'StartAppGuru' ? 'SG' : 'AX'}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-[#1C2433]">
                {companyFilter === 'BrainNeti'
                  ? 'BrainNeti Workspace'
                  : companyFilter === 'StartAppGuru'
                    ? 'StartAppGuru Workspace'
                    : 'AetherX Executive Control Centre'}
              </span>
              <Badge tone={companyFilter === 'BrainNeti' ? 'info' : companyFilter === 'StartAppGuru' ? 'brand' : 'neutral'}>
                {companyFilter === 'ALL' ? 'All Companies' : companyFilter}
              </Badge>
            </div>
            <p className="text-[11px] text-[#64748B] truncate">
              {companyFilter === 'BrainNeti'
                ? 'Isolated BrainNeti leads, campaigns, callers, calls & follow-ups'
                : companyFilter === 'StartAppGuru'
                  ? 'Isolated StartAppGuru leads, campaigns, caller, calls & follow-ups'
                  : 'Consolidated cross-company visibility across BrainNeti & StartAppGuru'}
            </p>
          </div>
        </div>
        <div className="text-[11px] text-[#64748B] tabular-nums">
          {totalLeads.toLocaleString('en-IN')} leads · {calls.length.toLocaleString('en-IN')} calls
        </div>
      </div>

      <PageHeader
        title={`Good ${greeting}, ${userName}`}
        subtitle={`${companyFilter === 'BrainNeti' ? 'BrainNeti Workspace · Operations & Calling' : companyFilter === 'StartAppGuru' ? 'StartAppGuru Workspace · Operations & Calling' : 'Real-time overview across BrainNeti & StartAppGuru'}${state.lastSyncAt ? ` · Synced ${new Date(state.lastSyncAt).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' })} IST` : ''}`}
        actions={
          <>
            <select
              aria-label="Filter dashboard by company"
              data-testid="company-switcher"
              value={companyFilter}
              onChange={(e) => {
                const val = e.target.value as any;
                setCompanyFilter(val);
                if (val === 'ALL' || val === 'BrainNeti' || val === 'StartAppGuru') {
                  store.setWorkspace?.(val);
                }
              }}
              className="h-9 rounded-xl neu-inset px-3 text-xs font-semibold text-[#1C2433] outline-none"
            >
              <option value="ALL">All Companies ({rawLeads.length})</option>
              <option value="BrainNeti">BrainNeti</option>
              <option value="StartAppGuru">StartAppGuru</option>
              <option value="UNMAPPED">Needs Review ({unmappedLeadsCount})</option>
            </select>
            <Segmented
              testid="overview-range"
              options={Object.keys(RANGES)}
              value={range}
              onChange={setRange}
            />
            <Link href="/app/reports">
              <Button variant="secondary">View reports</Button>
            </Link>
            <Link href="/app/telecalling">
              <Button>
                <PhoneCall className="w-4 h-4" />
                Dialer
              </Button>
            </Link>
          </>
        }
      />

      {/* Compact 8 Neumorphic KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 stagger">
        <Stat
          testid="stat-total-leads"
          label="Total Leads"
          value={totalLeads.toLocaleString('en-IN')}
          hint={`${assignedLeadsCount} assigned · ${unassignedLeadsCount} unassigned`}
          icon={Target}
        />
        <Stat
          testid="stat-active-customers"
          label="Active Customers"
          value={activeCustomers.toLocaleString('en-IN')}
          hint="retained accounts"
          icon={Users}
        />
        <Stat
          testid="stat-conversion-rate"
          label="Conversion Rate"
          value={convRate}
          hint={`${wonLeads} won`}
          icon={TrendingUp}
        />
        <Stat
          testid="stat-followups-due"
          label="Follow-ups Due"
          value={reminders.filter((r: any) => !r.done).length.toString()}
          hint={`${reminders.filter((r: any) => r.done).length} completed`}
          icon={Bell}
        />
        <Stat
          testid="stat-calls-today"
          label="Calls Today (IST)"
          value={callsToday.toString()}
          icon={PhoneCall}
          hint={`${callMetrics.totalAttempts} total · ${formatTalkDuration(callMetrics.totalTalkSeconds)} talk`}
        />
        <Stat
          testid="stat-active-employees"
          label="Active Callers"
          value={activeEmployees.toString()}
          icon={Briefcase}
          hint="telecalling agents"
        />
        <Stat
          testid="stat-tasks-completed"
          label="Tasks Completed"
          value={taskCompRate}
          icon={CheckCircle2}
          hint={`${completedTasks}/${tasks.length} tasks`}
        />
        <Stat
          testid="stat-upcoming-meetings"
          label="Upcoming Meetings"
          value={upcomingMeetings.length.toString()}
          icon={CalendarClock}
          hint="next 7 days"
        />
      </div>

      {/* Primary Operations Grid: Left (Callers & Lead Distribution) + Right (Quick Agenda) */}
      <div className="overview-main-grid">
        <div className="space-y-4 min-w-0">
          {/* Individual Caller Performance Dashboards */}
          <Card variant="clean" data-testid="admin-individual-callers">
            <CardHead
              title="Individual Caller Dashboards"
              sub="Click any caller to inspect live status, inbound/outbound breakdown, hourly analytics & timeline"
            />
            <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {employees
                .filter((e: any) => {
                  const isC = e.role === 'Caller' || String(e.email || '').toLowerCase().startsWith('caller');
                  if (!isC) return false;
                  if (companyFilter === 'BrainNeti' || companyFilter === 'StartAppGuru') {
                    return String(e.operationalCompany || '').toLowerCase() === companyFilter.toLowerCase();
                  }
                  return true;
                })
                .map((caller: any) => {
                  const callerCalls = rawCalls.filter(
                    (c: any) =>
                      c.employeeId === caller.id ||
                      c.employeeId === caller.userId ||
                      c.agent === caller.name ||
                      (caller.plivoNumber && c.callerNumber === caller.plivoNumber)
                  );
                  const live = deriveLiveCallerStatus(callerCalls);
                  const cm = computeCallMetrics(callerCalls);
                  const assignedCount = rawLeads.filter((l: any) => isLeadOwnedByUser(l, caller, employees)).length;
                  return (
                    <div
                      key={caller.id}
                      onClick={() => setActiveCallerModal(caller)}
                      data-testid={`open-caller-dashboard-${caller.id}`}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(ev) => {
                        if (ev.key === 'Enter' || ev.key === ' ') setActiveCallerModal(caller);
                      }}
                      className="cursor-pointer text-left p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E1E5ED] hover:border-brand/50 hover:bg-white hover:shadow-md transition-all group flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Avatar name={caller.name} size={34} />
                            <div className="min-w-0">
                              <p className="font-semibold text-sm text-[#1C2433] truncate group-hover:text-brand">
                                {caller.name}
                              </p>
                              <p className="text-[11px] text-[#778196] truncate">{caller.plivoNumber || caller.email}</p>
                            </div>
                          </div>
                          <ArrowUpRight className="w-4 h-4 text-[#778196] group-hover:text-brand shrink-0 mt-0.5 transition-colors" />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <Badge tone={live.tone}>{live.label}</Badge>
                          <select
                            aria-label={`Assign company for ${caller.name}`}
                            data-testid={`caller-company-select-${caller.id}`}
                            value={caller.operationalCompany || ''}
                            onClick={(ev) => ev.stopPropagation()}
                            onChange={async (ev) => {
                              ev.stopPropagation();
                              const nextCompany = ev.target.value;
                              const res = await fetch('/api/admin/manage-caller', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  employeeId: caller.id,
                                  currentEmail: caller.email,
                                  operationalCompany: nextCompany,
                                }),
                              });
                              if (res.ok) {
                                await store.refresh();
                              }
                            }}
                            className="h-6 rounded-lg border border-[#E1E5ED] bg-white px-1.5 text-[11px] font-medium text-[#1C2433] outline-none"
                          >
                            <option value="">Unmapped Company</option>
                            <option value="BrainNeti">BrainNeti</option>
                            <option value="StartAppGuru">StartAppGuru</option>
                          </select>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2 text-[11px] p-2 rounded-xl bg-white border border-[#E1E5ED]/80">
                        <div>
                          <p className="text-[#778196] text-[10px]">Calls / Ans</p>
                          <p className="font-semibold tabular-nums text-[#1C2433] mt-0.5">
                            {cm.totalAttempts} / <span className="text-[#26A879]">{cm.connectedCalls}</span>
                          </p>
                        </div>
                        <div>
                          <p className="text-[#778196] text-[10px]">Talk Time</p>
                          <p className="font-semibold tabular-nums text-[#1C2433] mt-0.5">
                            {formatTalkDuration(cm.totalTalkSeconds)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[#778196] text-[10px]">Leads</p>
                          <p className="font-semibold tabular-nums text-[#1C2433] mt-0.5">{assignedCount}</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </Card>

          {/* Category-Wise Lead Counts & Caller-Wise Lead Allocations */}
          <div className="grid md:grid-cols-2 gap-4">
            <Card variant="clean" data-testid="admin-category-counts">
              <CardHead title="Category-Wise Lead Counts" sub={`${categoryBreakdown.length} categories across ${totalLeads} leads · Click to inspect`} />
              <div className="px-4 py-2 max-h-52 overflow-auto thin-scroll divide-y divide-[#E1E5ED]/70 text-xs">
                {categoryBreakdown.slice(0, 12).map(([cat, c]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setActiveCategoryModal(cat)}
                    data-testid={`open-category-${cat}`}
                    className="w-full py-2 px-1.5 rounded-lg hover:bg-[#EEF1F6]/80 flex items-center justify-between gap-2 text-left transition-colors"
                  >
                    <span className="font-medium text-[#1C2433] truncate">{cat}</span>
                    <span className="tabular-nums text-[#778196] shrink-0 text-[11px]">
                      {c.total} · <span className="text-[#26A879]">{c.assigned} asgn</span> ·{' '}
                      <span className="text-[#E7A23A]">{c.unassigned} open</span>
                    </span>
                  </button>
                ))}
              </div>
            </Card>

            <Card variant="clean" data-testid="admin-caller-allocations">
              <CardHead title="Caller-Wise Lead Allocations" sub="Assigned vs unassigned distribution" />
              <div className="px-4 py-2 max-h-52 overflow-auto thin-scroll divide-y divide-[#E1E5ED]/70 text-xs">
                {callerLeadAllocations.map(([ownerName, count]) => (
                  <div key={ownerName} className="py-2 flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#1C2433]">{ownerName}</span>
                    <Badge tone={ownerName === 'Unassigned' ? 'warning' : 'success'}>{count} leads</Badge>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </div>

        {/* Right Column: Live Workspace Agenda (Recent Activity + Follow-ups) */}
        <div className="space-y-4 min-w-0">
          <Card variant="clean" data-testid="recent-activities">
            <CardHead title="Recent Activity" sub="Latest workspace updates" />
            <div className="px-4 py-3 space-y-3 max-h-[250px] overflow-y-auto thin-scroll">
              {activity.length === 0 ? (
                <p className="text-xs text-[#778196] py-6 text-center">No recent activity recorded</p>
              ) : (
                activity.slice(0, 6).map((a: any) => (
                  <div key={a.id} className="flex gap-2.5 items-start">
                    <Avatar name={a.who} size={26} />
                    <div className="min-w-0 text-xs">
                      <p className="text-[#64748B] leading-snug">
                        <span className="font-semibold text-[#1C2433]">{a.who}</span> {a.what}{' '}
                        <span className="font-semibold text-[#1C2433]">{a.target}</span>
                      </p>
                      <p className="text-[10px] text-[#778196] mt-0.5">{ago(a.time)}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card variant="clean" data-testid="upcoming-meetings">
            <CardHead
              title="Upcoming Meetings"
              sub="Next 7 days schedule"
              right={
                <Link href="/app/calendar" className="text-xs text-brand font-semibold hover:underline">
                  Calendar
                </Link>
              }
            />
            <div className="px-4 py-3 space-y-2 max-h-[210px] overflow-y-auto thin-scroll">
              {upcomingMeetings.length === 0 ? (
                <div className="py-2 text-center">
                  <p className="text-xs text-[#778196]">No upcoming meetings scheduled.</p>
                  <Link href="/app/calendar" className="inline-block mt-2">
                    <Button size="sm" variant="secondary">Schedule</Button>
                  </Link>
                </div>
              ) : (
                upcomingMeetings.slice(0, 5).map((m: any) => (
                  <div key={m.id} className="flex items-center gap-2.5 p-2 rounded-xl bg-[#F8FAFC] border border-[#E1E5ED]/80">
                    <div className="w-10 text-center rounded-lg bg-brand/10 py-1 shrink-0">
                      <p className="text-[9px] uppercase text-brand font-bold">
                        {new Date(m.date).toLocaleString('en-IN', { month: 'short' })}
                      </p>
                      <p className="text-xs font-bold text-[#1C2433]">{new Date(m.date).getDate()}</p>
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold truncate text-[#1C2433]">{m.title}</p>
                      <p className="text-[11px] text-[#778196] truncate">
                        {m.time} · {m.duration}m · {m.withPerson || 'Team'}
                      </p>
                    </div>
                    <Badge tone="neutral">{m.type}</Badge>
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      </div>

      <CallerAttendanceSection
        isPrivileged={state.session?.role === 'Admin' || state.session?.role === 'Developer'}
      />

      <AdminDailyPerformanceSection
        employees={employees}
        calls={rawCalls}
        reminders={reminders}
        companyFilter={companyFilter}
        onInspectCaller={setActiveCallerModal}
      />

      {/* Consolidated Organisation & Caller-Wise Call Analytics (Date-Filtered IST) */}
      <Card variant="clean" data-testid="consolidated-call-analytics">
        <CardHead
          title="Call & Talk-Time Analytics (IST)"
          sub={
            selectedCaller === 'ALL'
              ? `${callDateBounds.label} · All Callers · ${callMetrics.uniqueLeadsContacted} unique leads contacted`
              : `${callDateBounds.label} · ${selectedCaller} · ${callMetrics.uniqueLeadsContacted} unique leads contacted`
          }
          right={
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter calls by date"
                data-testid="overview-date-filter"
                value={callDatePreset}
                onChange={(e) => setCallDatePreset(e.target.value as DateFilterPreset)}
                className="h-8 rounded-lg neu-inset px-2.5 text-xs font-medium text-[#1C2433] outline-none"
              >
                <option value="today">Today</option>
                <option value="tomorrow">Tomorrow</option>
                <option value="yesterday">Yesterday</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="custom">Custom Date Range</option>
              </select>

              {callDatePreset === 'custom' && (
                <div className="flex items-center gap-1.5" data-testid="overview-custom-date-inputs">
                  <input
                    type="date"
                    aria-label="Start date"
                    data-testid="overview-custom-start"
                    value={callCustomStart}
                    onChange={(e) => setCallCustomStart(e.target.value)}
                    className="h-8 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                  />
                  <span className="text-[11px] text-[#778196]">to</span>
                  <input
                    type="date"
                    aria-label="End date"
                    data-testid="overview-custom-end"
                    value={callCustomEnd}
                    onChange={(e) => setCallCustomEnd(e.target.value)}
                    className="h-8 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                  />
                </div>
              )}

              <select
                aria-label="Filter calls by caller"
                data-testid="overview-caller-filter"
                value={selectedCaller}
                onChange={(e) => setSelectedCaller(e.target.value)}
                className="h-8 rounded-lg neu-inset px-2.5 text-xs font-medium text-[#1C2433] outline-none"
              >
                <option value="ALL">All Callers ({dateFilteredCalls.length})</option>
                {callerAnalytics.map((ca) => (
                  <option key={ca.callerName} value={ca.callerName}>
                    {ca.callerName} ({ca.totalAttempts})
                  </option>
                ))}
              </select>
            </div>
          }
        />
        <div className="px-4 sm:px-5 py-4 space-y-4">
          {/* Filtered Calling KPIs */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 text-xs">
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Total Calls</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5" data-testid="admin-total-calls">
                {callMetrics.totalAttempts}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Outbound</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5" data-testid="admin-outbound-calls">
                {callMetrics.outboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Inbound</p>
              <p className="text-base font-bold tabular-nums text-[#0EA5E9] mt-0.5" data-testid="admin-inbound-calls">
                {callMetrics.inboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Ans Out</p>
              <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5" data-testid="admin-ans-outbound">
                {callMetrics.answeredOutboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Ans In</p>
              <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5" data-testid="admin-ans-inbound">
                {callMetrics.answeredInboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Missed Out</p>
              <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5" data-testid="admin-missed-outbound">
                {callMetrics.missedOutboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Missed In</p>
              <p className="text-base font-bold tabular-nums text-[#E15B63] mt-0.5" data-testid="admin-missed-inbound">
                {callMetrics.missedInboundCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Failed</p>
              <p className="text-base font-bold tabular-nums text-[#E15B63] mt-0.5" data-testid="admin-failed-calls">
                {callMetrics.failedCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Total Talk</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5" data-testid="admin-total-talk">
                {formatTalkDuration(callMetrics.totalTalkSeconds)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Avg Talk</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5" data-testid="admin-avg-talk">
                {formatTalkDuration(callMetrics.avgTalkSeconds)}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Qualifying (&gt;90s)</p>
              <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5" data-testid="admin-qualifying-calls">
                {callMetrics.qualifyingCalls}
              </p>
            </div>
            <div className="p-2.5 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Short (≤90s)</p>
              <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5" data-testid="admin-short-calls">
                {callMetrics.nonQualifyingConnectedCalls}
              </p>
            </div>
          </div>

          {/* Clear Call State Breakdown */}
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#778196]">
            <span className="font-medium text-[#1C2433]">States:</span>
            <span>Initiated: <strong className="text-[#1C2433]">{callMetrics.initiatedCalls}</strong></span> ·
            <span>Ringing: <strong className="text-[#1C2433]">{callMetrics.ringingCalls}</strong></span> ·
            <span>Answered: <strong className="text-[#26A879]">{callMetrics.connectedCalls}</strong></span> ·
            <span>Completed: <strong className="text-[#26A879]">{callMetrics.completedCalls}</strong></span> ·
            <span>Missed: <strong className="text-[#E7A23A]">{callMetrics.missedCalls}</strong></span> ·
            <span>Busy: <strong className="text-[#1C2433]">{callMetrics.busyCalls}</strong></span> ·
            <span>Failed: <strong className="text-[#E15B63]">{callMetrics.failedCalls}</strong></span> ·
            <span>Cancelled: <strong className="text-[#778196]">{callMetrics.cancelledCalls}</strong></span>
          </div>

          {/* Caller-Wise Performance for Selected Date Range */}
          {displayedCallerAnalytics.length > 0 && (
            <div className="overflow-x-auto rounded-xl border border-[#E1E5ED] bg-white">
              <table className="w-full min-w-[780px] text-xs text-left border-collapse" data-testid="admin-caller-performance-table">
                <thead className="bg-[#F4F6FA] text-[#5B6478] uppercase text-[10px] font-semibold tracking-wider border-b border-[#E1E5ED]">
                  <tr>
                    <th className="px-4 py-3 whitespace-nowrap">Caller</th>
                    <th className="px-4 py-3 whitespace-nowrap">Total</th>
                    <th className="px-4 py-3 whitespace-nowrap">Out / In</th>
                    <th className="px-4 py-3 whitespace-nowrap">Ans Out / In</th>
                    <th className="px-4 py-3 whitespace-nowrap">Miss Out / In</th>
                    <th className="px-4 py-3 whitespace-nowrap">Failed</th>
                    <th className="px-4 py-3 whitespace-nowrap">Talk-Time</th>
                    <th className="px-4 py-3 whitespace-nowrap">Avg Talk</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E5ED]/80">
                  {displayedCallerAnalytics.map((ca) => (
                    <tr
                      key={ca.callerName}
                      onClick={() => setSelectedCaller((prev) => (prev === ca.callerName ? 'ALL' : ca.callerName))}
                      className={cn(
                        'hover:bg-[#F5F7FB] cursor-pointer transition-colors',
                        selectedCaller === ca.callerName && 'bg-brand/5'
                      )}
                    >
                      <td className="px-4 py-3 font-semibold text-[#1C2433] whitespace-nowrap">{ca.callerName}</td>
                      <td className="px-4 py-3 tabular-nums font-medium whitespace-nowrap">{ca.totalAttempts}</td>
                      <td className="px-4 py-3 tabular-nums font-medium whitespace-nowrap">
                        {ca.outboundCalls} / <span className="text-[#0EA5E9]">{ca.inboundCalls}</span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#26A879] font-medium whitespace-nowrap">
                        {ca.answeredOutboundCalls} / {ca.answeredInboundCalls}
                      </td>
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap">
                        <span className="text-[#E7A23A]">{ca.missedOutboundCalls}</span> /{' '}
                        <span className="text-[#E15B63]">{ca.missedInboundCalls}</span>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-[#E15B63] whitespace-nowrap">{ca.failedCalls}</td>
                      <td className="px-4 py-3 tabular-nums font-medium whitespace-nowrap">{formatTalkDuration(ca.totalTalkSeconds)}</td>
                      <td className="px-4 py-3 tabular-nums whitespace-nowrap">{formatTalkDuration(ca.avgTalkSeconds)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Hourly Breakdown (Inbound vs Outbound & Answered vs Missed) */}
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="p-3.5 rounded-xl border border-[#E1E5ED] bg-white/60" data-testid="admin-hourly-breakdown">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-[#1C2433]">Hourly Breakdown (IST)</p>
                <span className="text-[11px] text-[#778196]">Answered vs Missed · {visibleCalls.length} calls</span>
              </div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyCallBuckets}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                    <XAxis dataKey="hourLabel" tick={CHART.axis} axisLine={false} tickLine={false} interval={2} />
                    <YAxis tick={CHART.axis} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={CHART.tooltip as React.CSSProperties} />
                    <Bar dataKey="answered" name="Answered" stackId="a" fill="#26A879" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="missed" name="Missed/Other" stackId="a" fill="#E7A23A" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-[#E1E5ED] bg-white/60" data-testid="admin-hourly-direction">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs font-semibold text-[#1C2433]">Hourly Inbound vs Outbound (IST)</p>
                <span className="text-[11px] text-[#778196]">Talk-time: {formatTalkDuration(callMetrics.totalTalkSeconds)}</span>
              </div>
              <div className="h-44">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyCallBuckets}>
                    <CartesianGrid strokeDasharray="3 3" stroke={CHART.grid} vertical={false} />
                    <XAxis dataKey="hourLabel" tick={CHART.axis} axisLine={false} tickLine={false} interval={2} />
                    <YAxis tick={CHART.axis} axisLine={false} tickLine={false} allowDecimals={false} />
                    <Tooltip contentStyle={CHART.tooltip as React.CSSProperties} />
                    <Bar dataKey="outbound" name="Outbound" stackId="d" fill="#1D4ED8" radius={[2, 2, 0, 0]} />
                    <Bar dataKey="inbound" name="Inbound" stackId="d" fill="#0EA5E9" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>

          {/* Multi-Day Daily Breakdown */}
          {callDateBounds.isMultiDay && (
            <div className="rounded-xl border border-[#E1E5ED] overflow-hidden" data-testid="admin-daily-breakdown">
              <div className="px-3.5 py-2.5 bg-[#F0F2F7]/80 flex items-center justify-between border-b border-[#E1E5ED]">
                <p className="text-xs font-semibold text-[#1C2433]">Daily Breakdown ({callDateBounds.startIst} to {callDateBounds.endIst})</p>
                <span className="text-[11px] text-[#778196]">{dailyCallBuckets.length} active day(s)</span>
              </div>
              {dailyCallBuckets.length === 0 ? (
                <p className="px-3.5 py-4 text-xs text-[#778196] text-center">No calls recorded in this date range.</p>
              ) : (
                <div className="overflow-x-auto max-h-56 overflow-y-auto bg-white">
                  <table className="w-full min-w-[720px] text-xs text-left border-collapse">
                    <thead className="bg-[#F4F6FA] text-[#5B6478] uppercase text-[10px] font-semibold tracking-wider sticky top-0 z-10 border-b border-[#E1E5ED]">
                      <tr>
                        <th className="px-4 py-2.5 whitespace-nowrap">Date (IST)</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Total</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Outbound</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Inbound</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Ans Out / In</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Miss Out / In</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Failed</th>
                        <th className="px-4 py-2.5 whitespace-nowrap">Talk-Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E1E5ED]/80">
                      {dailyCallBuckets.map((d) => (
                        <tr key={d.dateIst} className="hover:bg-[#F5F7FB]">
                          <td className="px-4 py-2.5 font-semibold text-[#1C2433] whitespace-nowrap">{d.dateIst}</td>
                          <td className="px-4 py-2.5 tabular-nums font-medium whitespace-nowrap">{d.total}</td>
                          <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">{d.outbound}</td>
                          <td className="px-4 py-2.5 tabular-nums text-[#0EA5E9] whitespace-nowrap">{d.inbound}</td>
                          <td className="px-4 py-2.5 tabular-nums text-[#26A879] whitespace-nowrap">
                            {d.answeredOutbound} / {d.answeredInbound}
                          </td>
                          <td className="px-4 py-2.5 tabular-nums whitespace-nowrap">
                            <span className="text-[#E7A23A]">{d.missedOutbound}</span> /{' '}
                            <span className="text-[#E15B63]">{d.missedInbound}</span>
                          </td>
                          <td className="px-4 py-2.5 tabular-nums text-[#E15B63] whitespace-nowrap">{d.failed}</td>
                          <td className="px-4 py-2.5 tabular-nums font-medium whitespace-nowrap">{formatTalkDuration(d.talkSeconds)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Detailed Call Records Table */}
          <div className="rounded-xl border border-[#E1E5ED] overflow-hidden" data-testid="admin-detailed-call-records">
            <div className="px-3.5 py-2.5 bg-[#F0F2F7]/80 flex items-center justify-between border-b border-[#E1E5ED]">
              <p className="text-xs font-semibold text-[#1C2433]">
                Detailed Call Records ({visibleCalls.length})
              </p>
              <span className="text-[11px] text-[#778196]">All timestamps in Asia/Kolkata (IST)</span>
            </div>
            {activeRecordingCall && (
              <div
                className="px-3.5 py-2.5 bg-[#F4F6FA] border-b border-[#E1E5ED] flex flex-wrap items-center justify-between gap-3"
                data-testid="active-recording-player"
              >
                <div className="text-xs min-w-0">
                  <p className="font-semibold text-[#1C2433] truncate">
                    Playing: {activeRecordingCall.contact || activeRecordingCall.phone || 'Call'} ({activeRecordingCall.agent || 'Caller'})
                  </p>
                  <p className="text-[11px] text-[#778196]">
                    {formatIstDateOnly(activeRecordingCall)} · {formatIstTimeOnly(activeRecordingCall)} IST
                  </p>
                </div>
                <div className="flex items-center gap-2 flex-1 min-w-[260px] max-w-xl">
                  <audio
                    key={activeRecordingCall.id || activeRecordingCall.recordingUrl}
                    controls
                    autoPlay
                    src={activeRecordingCall.recordingUrl}
                    onError={() =>
                      toast.error('Unable to stream recording right now. Click Retry to refresh from Plivo.')
                    }
                    className="w-full h-9"
                  />
                  <button
                    type="button"
                    onClick={() => setActiveRecordingCall(null)}
                    className="p-1.5 rounded-lg text-[#778196] hover:text-[#1C2433] hover:bg-[#E1E5ED]/60"
                    title="Close player"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
            {visibleCalls.length === 0 ? (
              <p className="px-3.5 py-6 text-xs text-[#778196] text-center" data-testid="calls-empty-state">
                No calls recorded for this period.
              </p>
            ) : (
              <div className="w-full overflow-x-auto max-h-[380px] overflow-y-auto bg-white">
                <table className="w-full min-w-[1120px] table-fixed text-xs text-left border-collapse">
                  <colgroup>
                    <col className="w-[120px]" />
                    <col className="w-[160px]" />
                    <col className="w-[130px]" />
                    <col className="w-[96px]" />
                    <col className="w-[136px]" />
                    <col className="w-[104px]" />
                    <col className="w-[96px]" />
                    <col className="w-[88px]" />
                    <col className="w-[140px]" />
                    <col className="w-[130px]" />
                  </colgroup>
                  <thead className="bg-[#F4F6FA] text-[#5B6478] uppercase text-[10px] font-semibold tracking-wider sticky top-0 z-20 border-b border-[#E1E5ED] shadow-[0_1px_0_0_#E1E5ED]">
                    <tr>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Caller</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Lead</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Phone</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Direction</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Status</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Date</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Time (IST)</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Talk-Time</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Outcome</th>
                      <th className="px-4 py-3 align-middle whitespace-nowrap">Recording</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1E5ED]/80 bg-white">
                    {visibleCalls.slice(0, 100).map((c: any) => {
                      const isIn = String(c.direction || '').toLowerCase() === 'inbound';
                      const talkSec = getConnectedTalkSeconds(c);
                      return (
                        <tr key={c.id || c.plivoCallUuid} className="hover:bg-[#F5F7FB] transition-colors">
                          <td className="px-4 py-3 font-medium text-[#1C2433] truncate" title={c.agent || '—'}>
                            {c.agent || '—'}
                          </td>
                          <td className="px-4 py-3 truncate" title={c.contact || ''}>
                            {c.leadId ? (
                              <Link
                                href={`/app/leads/${c.leadId}`}
                                className="text-brand font-medium hover:underline inline-flex items-center gap-1 max-w-full"
                              >
                                <span className="truncate">{c.contact || 'View Lead'}</span>
                                <ArrowUpRight className="w-3 h-3 shrink-0" />
                              </Link>
                            ) : (
                              <span className="truncate block">{c.contact || '—'}</span>
                            )}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-[#5B6478] whitespace-nowrap">{c.phone || '—'}</td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <Badge tone={isIn ? 'info' : 'neutral'}>{isIn ? 'Inbound' : 'Outbound'}</Badge>
                          </td>
                          <td className="px-4 py-3 text-[#1C2433] truncate" title={c.technicalResult || ''}>
                            {c.technicalResult || '—'}
                          </td>
                          <td className="px-4 py-3 tabular-nums text-[#1C2433] whitespace-nowrap">{formatIstDateOnly(c)}</td>
                          <td className="px-4 py-3 tabular-nums text-[#5B6478] whitespace-nowrap">{formatIstTimeOnly(c)}</td>
                          <td className="px-4 py-3 tabular-nums font-medium text-[#1C2433] whitespace-nowrap">
                            {formatTalkDuration(talkSec)}
                          </td>
                          <td className="px-4 py-3 text-[#1C2433] truncate" title={c.disposition || ''}>
                            {c.disposition || '—'}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            {c.recordingUrl && String(c.recordingStatus || '').toLowerCase() === 'available' ? (
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => setActiveRecordingCall(c)}
                                  className={cn(
                                    'inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors',
                                    activeRecordingCall?.id === c.id
                                      ? 'bg-brand text-white'
                                      : 'bg-brand/10 text-brand hover:bg-brand/20'
                                  )}
                                >
                                  <Play className="w-3 h-3" />
                                  {activeRecordingCall?.id === c.id ? 'Playing' : 'Play'}
                                </button>
                                <a
                                  href={c.recordingUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-[#778196] hover:text-brand hover:underline text-[11px]"
                                >
                                  Open
                                </a>
                              </div>
                            ) : c.recordingStatus === 'Processing' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <Badge tone="warning">Processing</Badge>
                                <button
                                  type="button"
                                  disabled={retryingRecordingId === c.id}
                                  onClick={() => handleRetryRecording(c.id)}
                                  className="text-[11px] font-medium text-brand hover:underline disabled:opacity-50"
                                >
                                  {retryingRecordingId === c.id ? 'Checking…' : 'Retry'}
                                </button>
                              </div>
                            ) : c.recordingStatus === 'Failed' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <Badge tone="danger">Failed</Badge>
                                <button
                                  type="button"
                                  disabled={retryingRecordingId === c.id}
                                  onClick={() => handleRetryRecording(c.id)}
                                  className="text-[11px] font-medium text-brand hover:underline disabled:opacity-50"
                                >
                                  {retryingRecordingId === c.id ? 'Retrying…' : 'Retry'}
                                </button>
                              </div>
                            ) : (
                              <span className="text-[#778196]">Not Available</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </Card>

      {/* Row 2: Revenue Chart + Conversion Funnel */}
      <div className="grid lg:grid-cols-3 gap-4">
        <Card variant="clean" className="lg:col-span-2" data-testid="revenue-chart">
          <CardHead
            title="Revenue overview"
            sub={`Collected revenue · ${range}`}
            right={<span className="text-sm font-semibold tabular-nums text-[#1C2433]">{inr(revenueTotal)}</span>}
          />
          {revenueTotal === 0 && paidInvoices.length === 0 ? (
            <div className="h-72 flex items-center justify-center">
              <Empty
                title="No revenue recorded yet"
                text="Completed deals and paid invoices will populate your revenue timeline."
                action={
                  <Link href="/app/leads">
                    <Button size="sm">Manage Leads</Button>
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="h-72 px-2 pb-4">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={revenueData}>
                  <defs>
                    <linearGradient id="rev" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--brand)" stopOpacity={0.28} />
                      <stop offset="100%" stopColor="var(--brand)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke={CHART.grid} vertical={false} />
                  <XAxis dataKey="label" tick={CHART.axis} axisLine={false} tickLine={false} />
                  <YAxis
                    tick={CHART.axis}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      `₹${v >= 100000 ? (v / 100000).toFixed(1) + 'L' : (v / 1000).toFixed(0) + 'k'}`
                    }
                    width={52}
                  />
                  <Tooltip {...CHART.tooltip} formatter={(v: any) => inr(v)} />
                  <Area
                    type="monotone"
                    dataKey="target"
                    stroke="#CBD5E1"
                    strokeDasharray="4 4"
                    fill="none"
                    name="Target"
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke="var(--brand)"
                    strokeWidth={2.4}
                    fill="url(#rev)"
                    name="Revenue"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card data-testid="conversion-funnel">
          <CardHead title="Lead conversion funnel" sub="Stage-to-stage progression" />
          {totalLeads === 0 ? (
            <div className="p-6">
              <Empty
                title="No leads yet"
                text="Add leads to see your conversion funnel progression."
                action={
                  <Link href="/app/leads">
                    <Button size="sm">
                      <Plus className="w-3.5 h-3.5" />
                      Add Lead
                    </Button>
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="px-5 pb-5 space-y-3.5">
              {funnel.map(([k, v]: any, i: number) => {
                const max = Math.max(1, totalLeads);
                const pct = Math.round((v / max) * 100);
                if (isCaller) {
    const myRecordingsCount = calls.filter((c: any) => Boolean(c.recordingUrl)).length;
    return (
      <div className="space-y-5" data-testid="caller-dashboard">
        <PageHeader
          title={`Good ${greeting}, ${userName}`}
          subtitle="Your assigned leads, follow-ups due, calls, recordings and connected talk-time."
          actions={
            <>
              <Link href="/app/leads">
                <Button variant="secondary">My Leads ({totalLeads})</Button>
              </Link>
              <Link href="/app/telecalling">
                <Button>
                  <PhoneCall className="w-4 h-4" />
                  Dialer
                </Button>
              </Link>
            </>
          }
        />

        <div className="grid grid-cols-2 xl:grid-cols-4 gap-3 sm:gap-4 stagger">
          <Stat
            testid="caller-stat-assigned"
            label="Assigned Leads"
            value={totalLeads.toString()}
            hint="exclusively assigned to you"
            icon={Target}
          />
          <Stat
            testid="caller-stat-contacted"
            label="Leads Contacted"
            value={contactedLeadsCount.toString()}
            hint={`${wonLeads} converted`}
            icon={CheckCircle2}
          />
          <Stat
            testid="caller-stat-pending"
            label="Pending Leads"
            value={pendingLeadsCount.toString()}
            hint="awaiting first/next dial"
            icon={FileClock}
          />
          <Stat
            testid="caller-stat-followups"
            label="Follow-ups Due"
            value={followUpsDueCount.toString()}
            hint="due today or overdue"
            icon={CalendarClock}
          />
        </div>

        <Card variant="clean" data-testid="caller-call-analytics">
          <CardHead
            title="My Calls, Recordings & Talk-Time (IST)"
            sub={`${callsToday} calls today · ${myRecordingsCount} recording(s) available`}
          />
          <div className="px-5 pb-5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Total Calls</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{callMetrics.totalAttempts}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Connected</p>
              <p className="text-base font-bold tabular-nums text-[#26A879] mt-0.5">{callMetrics.connectedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Missed</p>
              <p className="text-base font-bold tabular-nums text-[#E7A23A] mt-0.5">{callMetrics.missedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Busy</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">{callMetrics.busyCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Failed</p>
              <p className="text-base font-bold tabular-nums text-[#E15B63] mt-0.5">{callMetrics.failedCalls}</p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Talk-Time</p>
              <p className="text-base font-bold tabular-nums text-[#1C2433] mt-0.5">
                {formatTalkDuration(callMetrics.totalTalkSeconds)}
              </p>
            </div>
            <div className="p-3 rounded-xl neu-surface">
              <p className="text-[10px] uppercase tracking-wider text-[#778196]">Recordings</p>
              <p className="text-base font-bold tabular-nums text-brand mt-0.5">{myRecordingsCount}</p>
            </div>
          </div>
        </Card>

        <CallerDailyPerformanceCard calls={calls} reminders={reminders} />
      </div>
    );
  }

  return (
                  <div key={k}>
                    <div className="flex justify-between text-xs sm:text-sm mb-1.5">
                      <span className="text-[#778196] font-medium">{k}</span>
                      <span className="font-semibold tabular-nums text-[#1C2433]">
                        {v.toLocaleString('en-IN')}{' '}
                        <span className="text-[#778196] text-xs font-normal">{i ? `(${pct}%)` : ''}</span>
                      </span>
                    </div>
                    <div className="h-7 rounded-xl neu-inset p-1 overflow-hidden">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${Math.max(4, pct)}%` }}
                        transition={{ duration: 0.6, delay: i * 0.06, ease: [0.22, 1, 0.36, 1] }}
                        className="h-full rounded-lg"
                        style={{
                          background: 'linear-gradient(90deg, var(--brand), var(--brand2))',
                          opacity: 1 - i * 0.14,
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      </div>

      {/* Row 3: Lead Sources, Pending Tasks, Team Performance, Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card variant="clean" data-testid="lead-sources-chart" className="min-w-0">
          <CardHead title="Lead acquisition sources" sub="Share of total leads" />
          {sources.length === 0 ? (
            <div className="p-6">
              <Empty title="No lead sources" text="Sources will appear as leads are captured." />
            </div>
          ) : (
            <>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={sources} dataKey="value" innerRadius={52} outerRadius={80} paddingAngle={3}>
                      {sources.map((s, i) => (
                        <Cell key={s.name} fill={SOURCE_COLORS[i % SOURCE_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip {...CHART.tooltip} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-2 px-5 pb-5 text-xs">
                {sources.map((s, i) => (
                  <div key={s.name} className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ background: SOURCE_COLORS[i % SOURCE_COLORS.length] }}
                    />
                    <span className="text-[#778196] flex-1 truncate">{s.name}</span>
                    <span className="font-semibold tabular-nums text-[#1C2433]">{s.value}</span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        <Card variant="clean" data-testid="pending-tasks">
          <CardHead
            title="Pending tasks"
            right={
              <Link href="/app/tasks" className="text-xs text-brand font-semibold hover:underline">
                All tasks
              </Link>
            }
          />
          <div className="px-5 pb-5 space-y-3">
            {tasks.filter((t: any) => !['Done', 'Completed', 'Cancelled'].includes(t.status)).length === 0 ? (
              <Empty
                title="All tasks completed"
                text="Create new tasks to assign to your team."
                action={
                  <Link href="/app/tasks">
                    <Button size="sm">Create Task</Button>
                  </Link>
                }
              />
            ) : (
              tasks
                .filter((t: any) => !['Done', 'Completed', 'Cancelled'].includes(t.status))
                .slice(0, 5)
                .map((t: any) => (
                  <div key={t.id} className="flex items-center gap-3 p-2.5 rounded-xl neu-surface">
                    <span className="w-4 h-4 rounded-md border border-[#778196]/40 shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm truncate font-medium text-[#1C2433]">{t.title}</p>
                      <p className="text-xs text-[#778196]">
                        {t.assignee || 'Unassigned'} · due {fmtDate(t.due)}
                      </p>
                    </div>
                    <Badge>{t.priority}</Badge>
                  </div>
                ))
            )}
          </div>
        </Card>
      </div>

      {/* Row 4: Team Performance & Notifications */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card variant="clean" data-testid="employee-performance">
          <CardHead title="Team performance" sub="Activity score & deals" />
          {employees.length === 0 ? (
            <div className="p-6">
              <Empty
                title="No employees added"
                text="Add employees to track attendance and performance."
                action={
                  <Link href="/app/employees">
                    <Button size="sm">Add Employee</Button>
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="h-60 px-2 pb-3">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={employees.slice(0, 6).map((e: any) => ({
                    name: e.name.split(' ')[0],
                    score: e.score || 0,
                    deals: e.dealsWon || 0,
                  }))}
                  layout="vertical"
                  margin={{ left: 10 }}
                >
                  <CartesianGrid stroke={CHART.grid} horizontal={false} />
                  <XAxis type="number" tick={CHART.axis} axisLine={false} tickLine={false} domain={[0, 100]} />
                  <YAxis type="category" dataKey="name" tick={CHART.axis} axisLine={false} tickLine={false} width={60} />
                  <Tooltip {...CHART.tooltip} />
                  <Bar dataKey="score" fill="var(--brand)" radius={[0, 8, 8, 0]} barSize={14} name="Score" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card data-testid="recent-notifications">
          <CardHead
            title="Notifications & alerts"
            right={
              <Link
                href="/app/reminders"
                className="text-xs text-brand font-semibold flex items-center gap-1 hover:underline"
              >
                View all <ArrowUpRight className="w-3 h-3" />
              </Link>
            }
          />
          <div className="px-5 pb-5 space-y-3">
            {notifications.length === 0 ? (
              <Empty
                title="All caught up"
                text="Workspace alerts, call events and reminders appear here."
                icon={Bell}
              />
            ) : (
              notifications.slice(0, 5).map((n: any) => (
                <div key={n.id} className="flex items-start justify-between gap-3 p-2.5 rounded-xl neu-surface">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate text-[#1C2433]">{n.title}</p>
                    <p className="text-xs text-[#778196] truncate">{n.body}</p>
                  </div>
                  <span className="text-[11px] text-[#778196] shrink-0">{ago(n.time)}</span>
                </div>
              ))
            )}
          </div>
        </Card>
      </div>

      <AdminCallerDashboardModal
        open={Boolean(activeCallerModal)}
        onClose={() => setActiveCallerModal(null)}
        caller={activeCallerModal}
        allLeads={rawLeads}
        allCalls={rawCalls}
        employees={employees}
        reminders={reminders}
      />

      <CompanyLeadsModal
        open={Boolean(activeCategoryModal)}
        onClose={() => setActiveCategoryModal(null)}
        category={activeCategoryModal}
        allLeads={rawLeads}
        allCalls={rawCalls}
        reminders={reminders}
      />
    </div>
  );
}
