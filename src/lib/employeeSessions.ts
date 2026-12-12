import crypto from 'crypto';
import { prisma, isPostgresConfigured } from '@/lib/prisma';

export const INACTIVITY_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes without heartbeat -> Inactive

export function toIstDateKey(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

/**
 * Merges overlapping [startMs, endMs] intervals so concurrent/overlapping sessions
 * for the same employee are never double-counted in total active duration.
 */
export function mergeIntervalsAndSumSeconds(intervals: Array<[number, number]>): number {
  const valid = intervals
    .filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s)
    .sort((a, b) => a[0] - b[0]);
  if (valid.length === 0) return 0;

  let totalMs = 0;
  let [curStart, curEnd] = valid[0];
  for (let i = 1; i < valid.length; i++) {
    const [s, e] = valid[i];
    if (s <= curEnd) {
      curEnd = Math.max(curEnd, e);
    } else {
      totalMs += curEnd - curStart;
      curStart = s;
      curEnd = e;
    }
  }
  totalMs += curEnd - curStart;
  return Math.max(0, Math.round(totalMs / 1000));
}

export async function createEmployeeSession(opts: {
  id?: string;
  userId: string;
  employeeName: string;
  email: string;
  role: string;
}): Promise<string> {
  const id = opts.id || crypto.randomUUID();
  if (!isPostgresConfigured()) return id;
  try {
    const now = new Date();
    await prisma.employeeSession.create({
      data: {
        id,
        userId: opts.userId,
        employeeName: opts.employeeName,
        email: opts.email,
        role: opts.role,
        loginAt: now,
        logoutAt: null,
        lastActiveAt: now,
        status: 'Online',
        logoutType: '',
        forcedBy: '',
        istDate: toIstDateKey(now),
        durationSec: 0,
      },
    });
  } catch {
    // Never block login if attendance table is unavailable
  }
  return id;
}

export async function touchEmployeeSession(sid?: string): Promise<{ forced?: boolean }> {
  if (!sid || !isPostgresConfigured()) return {};
  try {
    const row = await prisma.employeeSession.findUnique({
      where: { id: sid },
      select: { id: true, loginAt: true, status: true, logoutType: true },
    });
    if (!row) return {};
    if (row.logoutType === 'forced' || row.logoutType === 'explicit' || row.logoutType === 'expired') {
      return { forced: row.logoutType === 'forced' };
    }
    const now = new Date();
    const durationSec = Math.max(0, Math.round((now.getTime() - row.loginAt.getTime()) / 1000));
    await prisma.employeeSession.update({
      where: { id: sid },
      data: {
        lastActiveAt: now,
        status: 'Online',
        logoutType: '',
        logoutAt: null,
        durationSec,
      },
    });
  } catch {
    // Non-fatal
  }
  return {};
}

export async function closeEmployeeSession(
  sid: string | undefined,
  logoutType: 'explicit' | 'forced' | 'expired' = 'explicit',
  forcedBy = ''
): Promise<boolean> {
  if (!sid || !isPostgresConfigured()) return false;
  try {
    const row = await prisma.employeeSession.findUnique({ where: { id: sid } });
    if (!row) return false;
    // Idempotent guard: never overwrite an already explicitly/force/expired closed session
    if (row.logoutAt || ['explicit', 'forced', 'expired'].includes(row.logoutType)) {
      return false;
    }
    const now = new Date();
    const durationSec = Math.max(0, Math.round((now.getTime() - row.loginAt.getTime()) / 1000));
    const res = await prisma.employeeSession.updateMany({
      where: {
        id: sid,
        logoutAt: null,
        logoutType: { notIn: ['explicit', 'forced', 'expired'] },
      },
      data: {
        status: 'Offline',
        logoutAt: now,
        lastActiveAt: now,
        logoutType,
        forcedBy: forcedBy || row.forcedBy || '',
        durationSec,
      },
    });
    if (res.count > 0 && logoutType === 'explicit') {
      await prisma.activityLog
        .create({
          data: {
            id: crypto.randomUUID(),
            who: row.employeeName,
            what: 'signed out of workspace',
            target: sid,
            type: 'auth',
            time: now.toISOString(),
          },
        })
        .catch(() => {});
    }
    return res.count > 0;
  } catch {
    return false;
  }
}

export async function markExpiredSessionIfOpen(sid: string | undefined, expMs?: number): Promise<void> {
  if (!sid || !isPostgresConfigured()) return;
  try {
    const row = await prisma.employeeSession.findUnique({ where: { id: sid } });
    if (!row || row.logoutAt || ['explicit', 'forced', 'expired'].includes(row.logoutType)) return;
    const endDt = expMs && Number.isFinite(expMs) ? new Date(expMs) : row.lastActiveAt;
    const durationSec = Math.max(0, Math.round((endDt.getTime() - row.loginAt.getTime()) / 1000));
    await prisma.employeeSession.updateMany({
      where: {
        id: sid,
        logoutAt: null,
        logoutType: { notIn: ['explicit', 'forced', 'expired'] },
      },
      data: {
        status: 'Offline',
        logoutType: 'expired',
        logoutAt: endDt,
        durationSec,
      },
    });
  } catch {
    // Non-fatal
  }
}

export async function isSessionRevoked(sid?: string): Promise<boolean> {
  if (!sid || !isPostgresConfigured()) return false;
  try {
    const row = await prisma.employeeSession.findUnique({
      where: { id: sid },
      select: { logoutType: true },
    });
    return row?.logoutType === 'forced';
  } catch {
    return false;
  }
}

export async function sweepStaleEmployeeSessions(): Promise<void> {
  if (!isPostgresConfigured()) return;
  try {
    const cutoff = new Date(Date.now() - INACTIVITY_THRESHOLD_MS);
    const stale = await prisma.employeeSession.findMany({
      where: {
        status: 'Online',
        lastActiveAt: { lt: cutoff },
      },
      select: { id: true, loginAt: true, lastActiveAt: true },
    });
    for (const s of stale) {
      const durationSec = Math.max(0, Math.round((s.lastActiveAt.getTime() - s.loginAt.getTime()) / 1000));
      await prisma.employeeSession.updateMany({
        where: { id: s.id, status: 'Online' },
        data: {
          status: 'Inactive',
          logoutType: 'inactivity',
          durationSec,
        },
      });
    }
  } catch {
    // Non-fatal
  }
}
