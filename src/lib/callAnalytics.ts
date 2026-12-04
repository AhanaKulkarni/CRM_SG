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

export interface CallMetricsSummary {
  totalAttempts: number;
  connectedCalls: number;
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
  const todayIst = toIstDateKey(now);
  const weekAgoIst = toIstDateKey(new Date(now.getTime() - 6 * 86400_000));
  const monthPrefixIst = todayIst.slice(0, 7);

  let connectedCalls = 0;
  let missedCalls = 0;
  let busyCalls = 0;
  let failedCalls = 0;
  let totalTalkSeconds = 0;
  let longestCallSeconds = 0;
  let callsToday = 0;
  let callsThisWeek = 0;
  let callsThisMonth = 0;

  const uniqueLeads = new Set<string>();

  for (const c of calls) {
    const tr = String(c?.technicalResult || '').toLowerCase();
    const talkSec = getConnectedTalkSeconds(c);

    if (isConnectedCall(c)) {
      connectedCalls++;
      totalTalkSeconds += talkSec;
      if (talkSec > longestCallSeconds) longestCallSeconds = talkSec;
    } else if (tr === 'busy') {
      busyCalls++;
    } else if (tr === 'failed') {
      failedCalls++;
    } else {
      // No Answer, Rejected, Unavailable, Ringing, Initiated
      missedCalls++;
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
    totalAttempts: calls.length,
    connectedCalls,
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

export function computeCallerWiseAnalytics(calls: any[], callerNames: string[], now = new Date()) {
  const allNames = Array.from(
    new Set([
      ...callerNames,
      ...calls.map((c: any) => String(c?.agent || '').trim()).filter(Boolean),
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
