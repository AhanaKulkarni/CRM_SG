import crypto from 'crypto';
import { prisma, isPostgresConfigured } from '@/lib/prisma';

export const INACTIVITY_THRESHOLD_MS = 5 * 60 * 1000; // 5 minutes without heartbeat -> Auto-Offline

export function toIstDateKey(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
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
    // Never block login if attendance table is not migrated yet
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
    if (row.logoutType === 'forced' || row.logoutType === 'explicit') {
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
    const now = new Date();
    const durationSec = Math.max(0, Math.round((now.getTime() - row.loginAt.getTime()) / 1000));
    await prisma.employeeSession.update({
      where: { id: sid },
      data: {
        status: 'Offline',
        logoutAt: now,
        lastActiveAt: now,
        logoutType,
        forcedBy: forcedBy || row.forcedBy || '',
        durationSec,
      },
    });
    return true;
  } catch {
    return false;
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
      await prisma.employeeSession.update({
        where: { id: s.id },
        data: {
          status: 'Offline',
          logoutType: 'inactivity',
          durationSec,
        },
      });
    }
  } catch {
    // Non-fatal
  }
}
