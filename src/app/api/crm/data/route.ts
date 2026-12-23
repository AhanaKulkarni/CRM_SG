import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { localDb } from '@/db';
import { dbRepo } from '@/db/repo';
import {
  getAuthorizedPlivoCallerId,
  isLeadOwnedByUser,
  isRecordAllowedForCallerCompany,
  resolveUserOperationalCompany,
} from '@/lib/rbac';
import { deduplicateCalls } from '@/lib/callAnalytics';
import { touchEmployeeSession } from '@/lib/employeeSessions';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: Request) {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
      );
    }

    const hb = await touchEmployeeSession((user as any).sid);
    if (hb.forced) {
      return NextResponse.json(
        { error: 'Session ended by Administrator' },
        { status: 401, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
      );
    }

    const url = new URL(request.url);
    const scope = url.searchParams.get('scope');
    if (scope === 'calls') {
      const [callLogs, authorisedUsers, employees, activityLogs, notifications] = await Promise.all([
        dbRepo.get('callLogs').then((r) => r || []),
        dbRepo.get('authorisedUsers').then((r) => r || []),
        dbRepo.get('employees').then((r) => r || []),
        dbRepo.get('activityLogs').then((r) => r || []),
        dbRepo.get('notifications').then((r) => r || []),
      ]);
      const isCaller = user.role === 'Caller';
      const callerName = user.name;
      const callerCompany = resolveUserOperationalCompany(user, [...authorisedUsers, ...employees]);
      const userDisplayById = new Map<string, string>();
      const didToUser = new Map<string, { id: string; name: string }>();
      for (const u of [...authorisedUsers, ...employees]) {
        if (u?.id && u?.name) userDisplayById.set(u.id, u.name);
        if (u?.role === 'Caller' || String(u?.email || '').toLowerCase().startsWith('caller')) {
          const auth = getAuthorizedPlivoCallerId(u);
          if (auth.authorized && auth.callerId) {
            const digits = String(auth.callerId).replace(/\D/g, '').slice(-10);
            if (digits) didToUser.set(digits, { id: u.id, name: u.name });
          }
        }
      }
      const isRawPhoneOrSip = (v?: string) => {
        const s = String(v || '').trim();
        if (!s || s === 'Telecaller') return true;
        if (/^sip:/i.test(s) || s.toLowerCase().startsWith('aetherx_')) return true;
        return /^\+?\d{7,}$/.test(s.replace(/[\s()-]/g, ''));
      };
      const normalizedCalls = deduplicateCalls(callLogs).map((c: any) => {
        const { providerRecordingUrl, ...rest } = c;
        const callerIdDigits = String(c.callerId || '').replace(/\D/g, '').slice(-10);
        const phoneDigits = String(c.phone || '').replace(/\D/g, '').slice(-10);
        const didOwner =
          (callerIdDigits && didToUser.get(callerIdDigits)) ||
          (phoneDigits && didToUser.get(phoneDigits)) ||
          undefined;
        const resolvedEmployeeId = c.employeeId || didOwner?.id || '';
        let resolvedAgent =
          (resolvedEmployeeId && userDisplayById.get(resolvedEmployeeId)) ||
          (!isRawPhoneOrSip(c.agent) ? c.agent : '') ||
          didOwner?.name ||
          'Unassigned';
        if (isRawPhoneOrSip(resolvedAgent)) resolvedAgent = 'Unassigned';
        const hasRec = Boolean(providerRecordingUrl || c.recordingUrl);
        const trLower = String(c.technicalResult || '').toLowerCase();
        const isConnected = trLower === 'answered/connected' || trLower === 'completed';
        const callAgeMs = Date.now() - (Date.parse(c.endTime || c.startTime || c.timestamp || '') || 0);
        const durSec = Number(c.duration || c.recordingDuration || 0);
        const storedStatus = String(c.recordingStatus || '').trim();
        let normalizedRecStatus: 'Available' | 'Processing' | 'Failed' | 'Not Available' = 'Not Available';
        if (hasRec) normalizedRecStatus = 'Available';
        else if (storedStatus === 'Not Available' || !isConnected || durSec <= 1) normalizedRecStatus = 'Not Available';
        else normalizedRecStatus = callAgeMs > 10 * 60_000 ? 'Failed' : 'Processing';
        return {
          ...rest,
          employeeId: resolvedEmployeeId,
          agent: resolvedAgent,
          recordingUrl: providerRecordingUrl ? `/api/plivo/recordings/${c.id}` : c.recordingUrl || '',
          recordingStatus: normalizedRecStatus,
        };
      });
      const userAuth = getAuthorizedPlivoCallerId(user);
      const myDidDigits = userAuth.authorized ? String(userAuth.callerId).replace(/\D/g, '').slice(-10) : '';
      const scopedCalls = isCaller
        ? normalizedCalls.filter(
            (c: any) =>
              (c.employeeId === user.id ||
                c.agent === callerName ||
                (myDidDigits &&
                  (String(c.callerId || '').replace(/\D/g, '').slice(-10) === myDidDigits ||
                    String(c.phone || '').replace(/\D/g, '').slice(-10) === myDidDigits))) &&
              isRecordAllowedForCallerCompany(c.operationalCompany, callerCompany)
          )
        : normalizedCalls;
      const scopedNotifications = isCaller
        ? notifications.filter((n: any) => {
            const t = String(n?.type || '');
            if (t.startsWith('incoming_call:')) return t === `incoming_call:${user.id}`;
            return true;
          })
        : notifications;
      return NextResponse.json(
        { calls: scopedCalls, activity: activityLogs, notifications: scopedNotifications },
        { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
      );
    }

    const all = await dbRepo.getAll();
    const settings = (all.organisationSettings || [])[0] || {};
    const org = (all.organisations || [])[0] || {};

  const brand = {
    name: settings.brandName || org.name || 'StartAppGuru CRM',
    short: settings.brandShort || 'StartAppGuru',
    logo: settings.logo || org.logo || '/logo.png',
    favicon: settings.favicon || '/logo.png',
    primary: settings.primaryColor || org.primaryColor || '#1E2B6D',
    secondary: settings.secondaryColor || org.secondaryColor || '#22C55E',
    loginHeadline: settings.loginHeadline || 'Accelerate your entire revenue engine',
    loginSub: settings.loginSub || 'Manage leads, run telecalling campaigns, record calls and grow your business — all in one platform.',
    company: {
      legal: settings.legalName || 'Start App Guru Pvt. Ltd.',
      gst: settings.gstNumber || '',
      email: settings.billingEmail || 'hello@startappguru.com',
      phone: settings.phone || '',
      website: settings.website || 'https://startappguru.com',
      address: settings.address || '',
    },
  };

  const bot = {
    name: 'Nexa',
    greeting: 'Namaste! I am Nexa, your AI assistant. How can I help you today?',
    qualify: true,
    booking: true,
    handoff: true,
  };

  const isCaller = user.role === 'Caller';
  const callerName = user.name;
  const callerCompany = resolveUserOperationalCompany(user, [...(all.authorisedUsers || []), ...(all.employees || [])]);

  const activeLeads = (all.leads || []).filter((l: any) => !l.deletedAt);
  const deletedLeadsCount = isCaller
    ? 0
    : typeof (all as any).deletedLeadsCount === 'number'
      ? (all as any).deletedLeadsCount
      : (all.leads || []).filter((l: any) => Boolean(l.deletedAt)).length;

  // Strict caller scoping: Callers see ONLY leads explicitly assigned to them AND matching their operational company
  const scopedLeads = isCaller
    ? activeLeads.filter(
        (l: any) =>
          isLeadOwnedByUser(l, user, all.employees || []) &&
          isRecordAllowedForCallerCompany(l.operationalCompany, callerCompany)
      )
    : activeLeads;

  const userDisplayById = new Map<string, string>();
  const didToUser = new Map<string, { id: string; name: string }>();
  for (const u of [...(all.authorisedUsers || []), ...(all.employees || [])]) {
    if (u?.id && u?.name) userDisplayById.set(u.id, u.name);
    if (u?.role === 'Caller' || String(u?.email || '').toLowerCase().startsWith('caller')) {
      const auth = getAuthorizedPlivoCallerId(u);
      if (auth.authorized && auth.callerId) {
        const digits = String(auth.callerId).replace(/\D/g, '').slice(-10);
        if (digits) didToUser.set(digits, { id: u.id, name: u.name });
      }
    }
  }

  const isRawPhoneOrSip = (v?: string) => {
    const s = String(v || '').trim();
    if (!s || s === 'Telecaller') return true;
    if (/^sip:/i.test(s) || s.toLowerCase().startsWith('aetherx_')) return true;
    return /^\+?\d{7,}$/.test(s.replace(/[\s()-]/g, ''));
  };

  const normalizedCalls = deduplicateCalls(all.callLogs || []).map((c: any) => {
    const { providerRecordingUrl, ...rest } = c;
    const callerIdDigits = String(c.callerId || '').replace(/\D/g, '').slice(-10);
    const phoneDigits = String(c.phone || '').replace(/\D/g, '').slice(-10);
    const didOwner =
      (callerIdDigits && didToUser.get(callerIdDigits)) ||
      (phoneDigits && didToUser.get(phoneDigits)) ||
      undefined;
    const resolvedEmployeeId = c.employeeId || didOwner?.id || '';
    let resolvedAgent =
      (resolvedEmployeeId && userDisplayById.get(resolvedEmployeeId)) ||
      (!isRawPhoneOrSip(c.agent) ? c.agent : '') ||
      didOwner?.name ||
      'Unassigned';
    if (isRawPhoneOrSip(resolvedAgent)) resolvedAgent = 'Unassigned';

    const hasRec = Boolean(providerRecordingUrl || c.recordingUrl);
    const trLower = String(c.technicalResult || '').toLowerCase();
    const isConnected = trLower === 'answered/connected' || trLower === 'completed';
    const callAgeMs = Date.now() - (Date.parse(c.endTime || c.startTime || c.timestamp || '') || 0);

    const durSec = Number(c.duration || c.recordingDuration || 0);
    const storedStatus = String(c.recordingStatus || '').trim();
    let normalizedRecStatus: 'Available' | 'Processing' | 'Failed' | 'Not Available' = 'Not Available';
    if (hasRec) {
      normalizedRecStatus = 'Available';
    } else if (storedStatus === 'Not Available' || !isConnected || durSec <= 1) {
      normalizedRecStatus = 'Not Available';
    } else {
      normalizedRecStatus = callAgeMs > 10 * 60_000 ? 'Failed' : 'Processing';
    }

    return {
      ...rest,
      employeeId: resolvedEmployeeId,
      agent: resolvedAgent,
      recordingUrl: providerRecordingUrl ? `/api/plivo/recordings/${c.id}` : c.recordingUrl || '',
      recordingStatus: normalizedRecStatus,
    };
  });

  const userAuth = getAuthorizedPlivoCallerId(user);
  const myDidDigits = userAuth.authorized ? String(userAuth.callerId).replace(/\D/g, '').slice(-10) : '';
  const scopedCalls = isCaller
    ? normalizedCalls.filter(
        (c: any) =>
          (c.employeeId === user.id ||
            c.agent === callerName ||
            (myDidDigits &&
              (String(c.callerId || '').replace(/\D/g, '').slice(-10) === myDidDigits ||
                String(c.phone || '').replace(/\D/g, '').slice(-10) === myDidDigits))) &&
          isRecordAllowedForCallerCompany(c.operationalCompany, callerCompany)
      )
    : normalizedCalls;

  const scopedReminders = isCaller
    ? (all.reminders || []).filter(
        (r: any) =>
          (r.owner === callerName || !r.owner) &&
          isRecordAllowedForCallerCompany(r.operationalCompany, callerCompany)
      )
    : all.reminders || [];

  const reminderById = new Map<string, any>();
  for (const r of all.reminders || []) {
    if (r?.id) reminderById.set(r.id, r);
  }
  const scopedReminderIds = new Set(scopedReminders.map((r: any) => r.id));

  const scopedNotifications = (isCaller
    ? (all.notifications || []).filter((n: any) => {
        const t = String(n?.type || '');
        if (t.startsWith('incoming_call:')) return t === `incoming_call:${user.id}`;
        if (String(n?.id || '').startsWith('notif-rem-')) {
          const rid = String(n.id).replace('notif-rem-', '');
          return scopedReminderIds.has(rid);
        }
        return true;
      })
    : all.notifications || []
  ).map((n: any) => {
    if (String(n?.id || '').startsWith('notif-rem-')) {
      const reminderId = String(n.id).replace('notif-rem-', '');
      const rem = reminderById.get(reminderId);
      const leadId = rem?.leadId || '';
      const targetUrl = leadId
        ? `/app/leads/${leadId}?followup=${reminderId}`
        : `/app/reminders?followup=${reminderId}`;
      return { ...n, reminderId, leadId, targetUrl };
    }
    return n;
  });

  const scopedTasks = isCaller
    ? (all.tasks || []).filter((t: any) => t.assignee === callerName || !t.assignee)
    : all.tasks || [];

  // Private Admin <-> Caller DM channels with strict caller RBAC isolation
  const baseChannels = (all.chatChannels || []).filter((c: any) => c.type !== 'dm');
  const callerUsers = (all.authorisedUsers || []).filter((u: any) => u.role === 'Caller');
  const callerDmChannels = callerUsers.map((u: any) => ({
    id: `dm-admin-${u.id}`,
    name: isCaller ? 'Admin (Direct)' : u.name,
    type: 'dm',
    targetUserId: u.id,
  }));

  const scopedChannels = isCaller
    ? [...baseChannels, ...callerDmChannels.filter((c: any) => c.targetUserId === user.id)]
    : [...baseChannels, ...callerDmChannels];

  const myDmChannelId = `dm-admin-${user.id}`;
  const scopedMessages = isCaller
    ? (all.chatMessages || []).filter(
        (m: any) =>
          !String(m.channelId || m.channel || '').startsWith('dm-') ||
          m.channelId === myDmChannelId ||
          m.channel === myDmChannelId
      )
    : all.chatMessages || [];

  const scopedCampaigns = isCaller
    ? (all.marketingCampaigns || []).filter((c: any) => {
        if (callerCompany && c.operationalCompany) {
          return String(c.operationalCompany).toLowerCase() === callerCompany.toLowerCase();
        }
        return Array.isArray(c.assignedCallers) && c.assignedCallers.includes(callerName);
      })
    : all.marketingCampaigns || [];

  const scopedLeadIds = new Set(scopedLeads.map((l: any) => l.id));
  const scopedLeadNames = new Set(scopedLeads.map((l: any) => String(l.name || '').trim()).filter(Boolean));
  const scopedNotes = isCaller
    ? (all.notes || []).filter((n: any) => {
        if (n.leadId) return scopedLeadIds.has(n.leadId);
        if (n.type === 'Lead' || n.type === 'Call') {
          return Boolean(n.related && scopedLeadNames.has(String(n.related).trim()));
        }
        return n.authorId === user.id || n.author === callerName;
      })
    : all.notes || [];

  return NextResponse.json({
    session: { ...user, operationalCompany: callerCompany },
    brand,
    bot,
    orgs: all.organisations || [],
    employees: all.employees || [],
    leads: scopedLeads,
    deletedLeadsCount,
    customers: all.customers || [],
    tasks: scopedTasks,
    todos: all.todos || [],
    events: all.calendarEvents || [],
    reminders: scopedReminders,
    notifications: scopedNotifications,
    campaigns: scopedCampaigns,
    calls: scopedCalls,
    notes: scopedNotes,
    invoices: all.invoices || [],
    channels: scopedChannels,
    messages: scopedMessages,
    tickets: all.supportTickets || [],
    workflows: all.automationWorkflows || [],
    runs: all.workflowRuns || [],
    integrations: all.integrations || [],
    activity: all.activityLogs || [],
    enquiries: all.enquiries || [],
    subscription: all.subscriptions?.[0] || { plan: 'Pro', seats: 4, renews: '2026-12-31' },
    billing: all.billingHistory || [],
    formFields: all.formFields || [],
    kb: [
      { id: 'kb0', title: 'Getting started with AetherX', category: 'Basics' },
      { id: 'kb1', title: 'Importing leads from Excel or CSV', category: 'Leads' },
      { id: 'kb2', title: 'Connecting Facebook & Instagram lead ads', category: 'Integrations' },
      { id: 'kb3', title: 'Setting up telecalling scripts', category: 'Telecalling' },
      { id: 'kb4', title: 'Managing roles and permissions', category: 'Admin' },
      { id: 'kb5', title: 'White-labelling your workspace', category: 'Admin' },
      { id: 'kb6', title: 'Using the AI Assistant', category: 'AI' },
    ],
    permissions: {
      Admin: ['view', 'create', 'edit', 'delete', 'export', 'settings'],
      Caller: ['view', 'create', 'edit'],
    },
    system: {
      maintenance: false,
      signups: false,
      twoFactor: false,
      region: 'Mumbai (ap-south-1)',
    },
    features: {
      'Lead Management': ['Starter', 'Growth', 'Pro'],
      Telecalling: ['Starter', 'Growth', 'Pro'],
      'Internal Chat': ['Starter', 'Growth', 'Pro'],
      Customers: ['Growth', 'Pro'],
      Marketing: ['Growth', 'Pro'],
      Employees: ['Growth', 'Pro'],
      Reports: ['Growth', 'Pro'],
      'AI Assistant': ['Growth', 'Pro'],
      Integrations: ['Pro'],
      'White-Label': ['Pro'],
      'Meta Integration': ['Pro'],
    },
  },
  {
    headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' },
  }
  );
  } catch (error: any) {
    console.error('GET /api/crm/data error:', error);
    return NextResponse.json(
      { error: error?.message || 'Failed to load workspace data from database.' },
      { status: 503, headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const body = await request.json().catch(() => ({}));
  if (body.action === 'reset') {
    localDb.reset();
    return NextResponse.json({ success: true, message: 'Database reset to clean state' });
  }
  return NextResponse.json({ success: true });
}
