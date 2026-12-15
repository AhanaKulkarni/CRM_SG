export const IST_TIMEZONE = 'Asia/Kolkata';

/**
 * Parses both ISO-8601 (`2026-12-04T14:20:21Z`) and Plivo space-separated UTC
 * timestamps (`2026-12-04 14:20:21` or `2026-12-04 14:20:21+00:00`) as UTC.
 */
export function parseUtcTimestamp(val?: string | Date | null): Date | null {
  if (!val) return null;
  if (val instanceof Date) return Number.isNaN(val.getTime()) ? null : val;
  let s = String(val).trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    s = s.replace(' ', 'T');
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) s += 'Z';
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toIstDateKey(isoOrDate?: string | Date | null): string {
  if (!isoOrDate) return '';
  const d = parseUtcTimestamp(isoOrDate);
  if (!d) {
    const s = String(isoOrDate);
    return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
  }
  // en-CA formats YYYY-MM-DD cleanly in Asia/Kolkata
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

export function formatIstDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = parseUtcTimestamp(iso);
  if (!d) return String(iso);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

export function formatTalkDuration(totalSeconds: number): string {
  const sec = Math.max(0, Math.round(Number(totalSeconds) || 0));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  if (hrs > 0) return `${hrs}h ${mins}m ${rem}s`;
  if (mins > 0) return `${mins}m ${rem}s`;
  return `${rem}s`;
}

export function isConnectedCall(c: any): boolean {
  const tr = String(c?.technicalResult || '').toLowerCase();
  if (tr === 'answered/connected' || tr === 'connected' || tr === 'completed') return true;
  if (['busy', 'no answer', 'rejected', 'failed', 'unavailable', 'ringing', 'initiated'].includes(tr)) {
    return false;
  }
  return Boolean(c?.answeredTime && c?.endTime && Number(c?.duration || 0) > 0);
}

/**
 * Computes actual connected talk-time in seconds.
 * Never counts ringing time or failed/busy/unanswered calls as talk-time.
 */
export function getConnectedTalkSeconds(c: any): number {
  if (!isConnectedCall(c)) return 0;

  if (c?.answeredTime && c?.endTime) {
    const startMs = new Date(c.answeredTime).getTime();
    const endMs = new Date(c.endTime).getTime();
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      return Math.round((endMs - startMs) / 1000);
    }
  }

  const dur = Number(c?.duration || 0);
  return dur > 0 ? Math.round(dur) : 0;
}

export function getCallIstDate(c: any): string {
  if (c?.startTime) return toIstDateKey(c.startTime);
  if (c?.timestamp) return toIstDateKey(c.timestamp);
  if (c?.createdAt) return toIstDateKey(c.createdAt);
  return String(c?.date || '').slice(0, 10);
}

export function isValidCallRecord(c: any, now = new Date()): boolean {
  if (!c) return false;
  const uuid = String(c.providerCallId || c.plivoCallUuid || c.callUuid || '');
  const tr = String(c.technicalResult || '').toLowerCase();
  const isSyntheticId = /^(plivo|call)-\d{10,}$/i.test(uuid);
  // Filter phantom/orphaned records created without a real CallUUID that never connected or ended
  if (
    isSyntheticId &&
    ['initiated', 'ringing', ''].includes(tr) &&
    !c.endTime &&
    !c.answeredTime &&
    Number(c.duration || 0) === 0
  ) {
    const t = parseUtcTimestamp(c.startTime || c.timestamp || c.createdAt)?.getTime() || 0;
    if (!t || now.getTime() - t > 10 * 60_000) return false;
  }
  return true;
}

export const DAILY_TALK_TARGET_MINUTES = 120;
export const DAILY_TALK_TARGET_SECONDS = DAILY_TALK_TARGET_MINUTES * 60;
export const DAILY_QUALIFYING_CALLS_TARGET = 45;
export const QUALIFYING_CALL_MIN_SECONDS = 90;

export function isQualifyingConnectedCall(c: any): boolean {
  return isConnectedCall(c) && getConnectedTalkSeconds(c) > QUALIFYING_CALL_MIN_SECONDS;
}

export interface CallMetricsSummary {
  totalAttempts: number;
  inboundCalls: number;
  outboundCalls: number;
  answeredInboundCalls: number;
  answeredOutboundCalls: number;
  missedInboundCalls: number;
  missedOutboundCalls: number;
  connectedCalls: number;
  qualifyingCalls: number;
  nonQualifyingConnectedCalls: number;
  pendingCrmUpdates: number;
  completedCalls: number;
  initiatedCalls: number;
  ringingCalls: number;
  cancelledCalls: number;
  missedCalls: number;
  busyCalls: number;
  failedCalls: number;
  uniqueLeadsContacted: number;
  totalTalkSeconds: number;
  avgTalkSeconds: number;
  longestCallSeconds: number;
  callsToday: number;
  callsThisWeek: number;
  callsThisMonth: number;
}

export function computeCallMetrics(calls: any[], now = new Date()): CallMetricsSummary {
  const validCalls = (calls || []).filter((c) => isValidCallRecord(c, now));
  const todayIst = toIstDateKey(now);
  const weekAgoIst = toIstDateKey(new Date(now.getTime() - 6 * 86400_000));
  const monthPrefixIst = todayIst.slice(0, 7);

  let inboundCalls = 0;
  let outboundCalls = 0;
  let answeredInboundCalls = 0;
  let answeredOutboundCalls = 0;
  let missedInboundCalls = 0;
  let missedOutboundCalls = 0;
  let connectedCalls = 0;
  let qualifyingCalls = 0;
  let nonQualifyingConnectedCalls = 0;
  let pendingCrmUpdates = 0;
  let completedCalls = 0;
  let initiatedCalls = 0;
  let ringingCalls = 0;
  let cancelledCalls = 0;
  let missedCalls = 0;
  let busyCalls = 0;
  let failedCalls = 0;
  let totalTalkSeconds = 0;
  let longestCallSeconds = 0;
  let callsToday = 0;
  let callsThisWeek = 0;
  let callsThisMonth = 0;

  const uniqueLeads = new Set<string>();

  for (const c of validCalls) {
    const tr = String(c?.technicalResult || '').toLowerCase();
    const isInbound = String(c?.direction || '').toLowerCase() === 'inbound';
    const talkSec = getConnectedTalkSeconds(c);
    const connected = isConnectedCall(c);

    if (isInbound) inboundCalls++;
    else outboundCalls++;

    if (connected) {
      connectedCalls++;
      if (talkSec > QUALIFYING_CALL_MIN_SECONDS) qualifyingCalls++;
      else nonQualifyingConnectedCalls++;
      if (c?.endTime || tr === 'completed' || tr === 'answered/connected') completedCalls++;
      if (isInbound) answeredInboundCalls++;
      else answeredOutboundCalls++;
      totalTalkSeconds += talkSec;
      if (talkSec > longestCallSeconds) longestCallSeconds = talkSec;
    } else if (tr === 'initiated') {
      initiatedCalls++;
    } else if (tr === 'ringing') {
      ringingCalls++;
    } else if (tr === 'cancelled' || tr === 'canceled') {
      cancelledCalls++;
      if (isInbound) missedInboundCalls++;
      else missedOutboundCalls++;
    } else if (tr === 'busy') {
      busyCalls++;
      if (isInbound) missedInboundCalls++;
      else missedOutboundCalls++;
    } else if (tr === 'failed') {
      failedCalls++;
      if (isInbound) missedInboundCalls++;
      else missedOutboundCalls++;
    } else {
      // No Answer, Rejected, Unavailable
      missedCalls++;
      if (isInbound) missedInboundCalls++;
      else missedOutboundCalls++;
    }

    const disp = String(c?.disposition || '').trim();
    if (!disp || disp === 'Pending Classification') {
      pendingCrmUpdates++;
    }

    const leadKey =
      c?.leadId ||
      (c?.phone ? String(c.phone).replace(/\D/g, '').slice(-10) : '') ||
      c?.contact ||
      '';
    if (leadKey) uniqueLeads.add(leadKey);

    const callDateIst = getCallIstDate(c);
    if (callDateIst) {
      if (callDateIst === todayIst) callsToday++;
      if (callDateIst >= weekAgoIst && callDateIst <= todayIst) callsThisWeek++;
      if (callDateIst.startsWith(monthPrefixIst)) callsThisMonth++;
    }
  }

  return {
    totalAttempts: validCalls.length,
    inboundCalls,
    outboundCalls,
    answeredInboundCalls,
    answeredOutboundCalls,
    missedInboundCalls,
    missedOutboundCalls,
    connectedCalls,
    qualifyingCalls,
    nonQualifyingConnectedCalls,
    pendingCrmUpdates,
    completedCalls,
    initiatedCalls,
    ringingCalls,
    cancelledCalls,
    missedCalls,
    busyCalls,
    failedCalls,
    uniqueLeadsContacted: uniqueLeads.size,
    totalTalkSeconds,
    avgTalkSeconds: connectedCalls > 0 ? Math.round(totalTalkSeconds / connectedCalls) : 0,
    longestCallSeconds,
    callsToday,
    callsThisWeek,
    callsThisMonth,
  };
}

export interface HourlyCallBucket {
  hourLabel: string;
  hour: number;
  total: number;
  inbound: number;
  outbound: number;
  answered: number;
  missed: number;
  talkSeconds: number;
}

export function computeHourlyCallAnalytics(calls: any[]): HourlyCallBucket[] {
  const buckets: HourlyCallBucket[] = Array.from({ length: 24 }, (_, hour) => ({
    hour,
    hourLabel: `${String(hour).padStart(2, '0')}:00`,
    total: 0,
    inbound: 0,
    outbound: 0,
    answered: 0,
    missed: 0,
    talkSeconds: 0,
  }));

  for (const c of calls) {
    const d = parseUtcTimestamp(c?.startTime || c?.timestamp || c?.createdAt || c?.date);
    if (!d) continue;
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: IST_TIMEZONE,
      hour: '2-digit',
      hour12: false,
    }).format(d);
    const hour = Math.max(0, Math.min(23, Number(hourStr) || 0));
    const b = buckets[hour];
    b.total++;
    const isInbound = String(c?.direction || '').toLowerCase() === 'inbound';
    if (isInbound) b.inbound++;
    else b.outbound++;

    if (isConnectedCall(c)) {
      b.answered++;
      b.talkSeconds += getConnectedTalkSeconds(c);
    } else {
      b.missed++;
    }
  }

  return buckets;
}

export function deriveLiveCallerStatus(callerCalls: any[]): {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'info' | 'neutral';
  lastActivityAt: string;
} {
  if (!callerCalls || callerCalls.length === 0) {
    return { label: 'Available · Not on call', tone: 'neutral', lastActivityAt: '' };
  }
  const sorted = [...callerCalls].sort((a, b) => {
    const tA = parseUtcTimestamp(a.endTime || a.startTime || a.timestamp || a.createdAt || a.date)?.getTime() || 0;
    const tB = parseUtcTimestamp(b.endTime || b.startTime || b.timestamp || b.createdAt || b.date)?.getTime() || 0;
    return tB - tA;
  });
  const latest = sorted[0];
  const lastActivityAt = latest.endTime || latest.startTime || latest.timestamp || latest.createdAt || '';
  const ageMs = Date.now() - (parseUtcTimestamp(latest.startTime || lastActivityAt)?.getTime() || 0);
  const tr = String(latest.technicalResult || '').toLowerCase();

  // Only treat Initiated / Ringing / Answered without endTime as live if within last 10 minutes
  if (ageMs < 10 * 60_000 && !latest.endTime) {
    if (tr === 'ringing') return { label: 'Ringing', tone: 'warning', lastActivityAt };
    if (tr === 'initiated') return { label: 'Call connecting', tone: 'info', lastActivityAt };
    if (tr === 'answered/connected') return { label: 'Currently on call', tone: 'success', lastActivityAt };
  }
  if (tr === 'busy') return { label: 'Not on call · Last: Busy', tone: 'warning', lastActivityAt };
  if (tr === 'failed') return { label: 'Not on call · Last: Failed', tone: 'danger', lastActivityAt };
  if (isConnectedCall(latest)) return { label: 'Available · Last: Completed', tone: 'success', lastActivityAt };
  return { label: `Available · Last: ${latest.technicalResult || 'Idle'}`, tone: 'neutral', lastActivityAt };
}

export function computeCallerWiseAnalytics(calls: any[], callerNames: string[], now = new Date()) {
  const isRawPhoneOrSip = (s: string) =>
    /^\+?\d{7,}$/.test(s.replace(/[\s()-]/g, '')) || s.toLowerCase().startsWith('aetherx_');

  const allNames = Array.from(
    new Set([
      ...callerNames.filter((n) => n && !isRawPhoneOrSip(n)),
      ...calls
        .map((c: any) => String(c?.agent || '').trim())
        .filter((n) => n && !isRawPhoneOrSip(n)),
    ])
  );

  return allNames.map((name) => {
    const callerCalls = calls.filter((c: any) => String(c?.agent || '').trim() === name);
    return {
      callerName: name,
      ...computeCallMetrics(callerCalls, now),
    };
  });
}

export type DateFilterPreset = 'today' | 'tomorrow' | 'yesterday' | 'this_week' | 'this_month' | '7d' | '30d' | 'custom';

export interface DateRangeBounds {
  startIst: string;
  endIst: string;
  isMultiDay: boolean;
  label: string;
}

export function deduplicateCalls(calls: any[]): any[] {
  const bLegSet = new Set<string>();
  for (const c of calls || []) {
    if (c?.bLegCallUuid) bLegSet.add(String(c.bLegCallUuid));
  }

  const byKey = new Map<string, any>();
  for (const c of calls || []) {
    if (!c || !isValidCallRecord(c)) continue;
    // Skip standalone B-leg rows if another row already tracks this B-leg UUID
    if (c.providerCallId && bLegSet.has(String(c.providerCallId)) && !c.bLegCallUuid) {
      continue;
    }
    const key = String(c.providerCallId || c.plivoCallUuid || c.callUuid || c.id || '');
    if (!key) continue;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, c);
      continue;
    }
    const score = (x: any) =>
      (x.endTime ? 4 : 0) +
      (Number(x.duration || 0) > 0 ? 2 : 0) +
      (x.recordingUrl ? 2 : 0) +
      (x.disposition && x.disposition !== 'Pending Classification' ? 1 : 0);
    if (score(c) >= score(prev)) {
      byKey.set(key, c);
    }
  }
  return Array.from(byKey.values());
}

export function resolveDateFilterBounds(
  preset: DateFilterPreset,
  customStart?: string,
  customEnd?: string,
  now = new Date()
): DateRangeBounds {
  const todayIst = toIstDateKey(now);
  const yesterdayIst = toIstDateKey(new Date(now.getTime() - 86400_000));
  const tomorrowIst = toIstDateKey(new Date(now.getTime() + 86400_000));
  const d7Ist = toIstDateKey(new Date(now.getTime() - 6 * 86400_000));
  const d30Ist = toIstDateKey(new Date(now.getTime() - 29 * 86400_000));

  let startIst = todayIst;
  let endIst = todayIst;
  let label = `Today (${todayIst})`;

  if (preset === 'tomorrow') {
    startIst = tomorrowIst;
    endIst = tomorrowIst;
    label = `Tomorrow (${tomorrowIst})`;
  } else if (preset === 'yesterday') {
    startIst = yesterdayIst;
    endIst = yesterdayIst;
    label = `Yesterday (${yesterdayIst})`;
  } else if (preset === 'this_week') {
    const [y, m, d] = todayIst.split('-').map(Number);
    const utcDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
    const daysSinceMon = (utcDay + 6) % 7;
    startIst = toIstDateKey(new Date(Date.UTC(y, m - 1, d - daysSinceMon)));
    endIst = todayIst;
    label = `This Week (${startIst} to ${todayIst})`;
  } else if (preset === 'this_month') {
    startIst = `${todayIst.slice(0, 7)}-01`;
    endIst = todayIst;
    label = `This Month (${startIst} to ${todayIst})`;
  } else if (preset === '7d') {
    startIst = d7Ist;
    endIst = todayIst;
    label = `Last 7 Days (${d7Ist} to ${todayIst})`;
  } else if (preset === '30d') {
    startIst = d30Ist;
    endIst = todayIst;
    label = `Last 30 Days (${d30Ist} to ${todayIst})`;
  } else if (preset === 'custom') {
    const s = (customStart || todayIst).slice(0, 10);
    const e = (customEnd || s).slice(0, 10);
    startIst = s <= e ? s : e;
    endIst = s <= e ? e : s;
    label = startIst === endIst ? startIst : `${startIst} to ${endIst}`;
  }

  return {
    startIst,
    endIst,
    isMultiDay: startIst !== endIst,
    label,
  };
}

export function filterCallsByDateBounds(calls: any[], bounds: { startIst: string; endIst: string }): any[] {
  return deduplicateCalls(calls)
    .filter((c: any) => {
      const dt = getCallIstDate(c);
      if (!dt) return false;
      return dt >= bounds.startIst && dt <= bounds.endIst;
    })
    .sort((a: any, b: any) => {
      const tA = parseUtcTimestamp(a.startTime || a.timestamp || a.createdAt || a.date)?.getTime() || 0;
      const tB = parseUtcTimestamp(b.startTime || b.timestamp || b.createdAt || b.date)?.getTime() || 0;
      return tB - tA;
    });
}

export function formatIstDateOnly(c: any): string {
  const d = parseUtcTimestamp(c?.startTime || c?.timestamp || c?.createdAt);
  if (!d) return getCallIstDate(c) || '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatIstTimeOnly(c: any): string {
  const d = parseUtcTimestamp(c?.startTime || c?.timestamp || c?.createdAt);
  if (!d) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: IST_TIMEZONE,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  }).format(d);
}

export interface DailyCallBucket {
  dateIst: string;
  total: number;
  inbound: number;
  outbound: number;
  answeredInbound: number;
  answeredOutbound: number;
  missedInbound: number;
  missedOutbound: number;
  failed: number;
  talkSeconds: number;
}

export function computeDailyCallBreakdown(calls: any[]): DailyCallBucket[] {
  const map = new Map<string, DailyCallBucket>();
  for (const c of calls) {
    const dateIst = getCallIstDate(c);
    if (!dateIst) continue;
    let b = map.get(dateIst);
    if (!b) {
      b = {
        dateIst,
        total: 0,
        inbound: 0,
        outbound: 0,
        answeredInbound: 0,
        answeredOutbound: 0,
        missedInbound: 0,
        missedOutbound: 0,
        failed: 0,
        talkSeconds: 0,
      };
      map.set(dateIst, b);
    }
    b.total++;
    const isInbound = String(c?.direction || '').toLowerCase() === 'inbound';
    const tr = String(c?.technicalResult || '').toLowerCase();
    const connected = isConnectedCall(c);
    if (isInbound) b.inbound++;
    else b.outbound++;

    if (connected) {
      if (isInbound) b.answeredInbound++;
      else b.answeredOutbound++;
      b.talkSeconds += getConnectedTalkSeconds(c);
    } else {
      if (isInbound) b.missedInbound++;
      else b.missedOutbound++;
      if (tr === 'failed') b.failed++;
    }
  }
  return Array.from(map.values()).sort((a, b) => b.dateIst.localeCompare(a.dateIst));
}

export interface DailyPerformanceTargetSummary extends CallMetricsSummary {
  talkMinutes: number;
  talkTargetMinutes: number;
  remainingTalkMinutes: number;
  remainingTalkSeconds: number;
  talkPct: number;
  qualifyingTarget: number;
  remainingQualifyingCalls: number;
  qualifyingPct: number;
  overallAchievementPct: number;
  targetAchieved: boolean;
  followUpsCompleted: number;
  followUpsPending: number;
  followUpsOverdue: number;
}

export function computeDailyPerformanceTargetSummary(
  calls: any[],
  reminders: any[] = [],
  now = new Date()
): DailyPerformanceTargetSummary {
  const cm = computeCallMetrics(deduplicateCalls(calls || []), now);
  const todayIst = toIstDateKey(now);
  const talkMinutes = Math.floor(cm.totalTalkSeconds / 60);
  const remainingTalkSeconds = Math.max(0, DAILY_TALK_TARGET_SECONDS - cm.totalTalkSeconds);
  const remainingTalkMinutes = Math.ceil(remainingTalkSeconds / 60);
  const talkPct = Math.min(100, Math.round((cm.totalTalkSeconds / DAILY_TALK_TARGET_SECONDS) * 100));
  const remainingQualifyingCalls = Math.max(0, DAILY_QUALIFYING_CALLS_TARGET - cm.qualifyingCalls);
  const qualifyingPct = Math.min(100, Math.round((cm.qualifyingCalls / DAILY_QUALIFYING_CALLS_TARGET) * 100));
  const overallAchievementPct = Math.round((talkPct + qualifyingPct) / 2);
  const targetAchieved =
    cm.totalTalkSeconds >= DAILY_TALK_TARGET_SECONDS &&
    cm.qualifyingCalls >= DAILY_QUALIFYING_CALLS_TARGET;

  const remList = reminders || [];
  const followUpsCompleted = remList.filter((r: any) => Boolean(r?.done)).length;
  const followUpsPending = remList.filter((r: any) => !r?.done).length;
  const followUpsOverdue = remList.filter(
    (r: any) => !r?.done && r?.due && String(r.due).slice(0, 10) < todayIst
  ).length;

  return {
    ...cm,
    talkMinutes,
    talkTargetMinutes: DAILY_TALK_TARGET_MINUTES,
    remainingTalkMinutes,
    remainingTalkSeconds,
    talkPct,
    qualifyingTarget: DAILY_QUALIFYING_CALLS_TARGET,
    remainingQualifyingCalls,
    qualifyingPct,
    overallAchievementPct,
    targetAchieved,
    followUpsCompleted,
    followUpsPending,
    followUpsOverdue,
  };
}
