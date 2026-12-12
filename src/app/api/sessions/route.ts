import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { prisma, isPostgresConfigured } from '@/lib/prisma';
import { dbRepo } from '@/db/repo';
import {
  closeEmployeeSession,
  mergeIntervalsAndSumSeconds,
  sweepStaleEmployeeSessions,
  toIstDateKey,
} from '@/lib/employeeSessions';

export const dynamic = 'force-dynamic';

function shiftIstDate(baseIst: string, deltaDays: number): string {
  const [y, m, d] = baseIst.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    await sweepStaleEmployeeSessions();

    const { searchParams } = new URL(request.url);
    const range = (searchParams.get('range') || 'today').toLowerCase();
    const dateFromParam = (searchParams.get('dateFrom') || '').trim();
    const dateToParam = (searchParams.get('dateTo') || '').trim();
    const filterUserId = (searchParams.get('userId') || '').trim();
    const includeNonCallers = searchParams.get('includeNonCallers') !== 'false';

    const todayIst = toIstDateKey(new Date());
    let startIst = todayIst;
    let endIst = todayIst;

    if (range === 'yesterday') {
      startIst = shiftIstDate(todayIst, -1);
      endIst = startIst;
    } else if (range === '7d' || range === 'last7days') {
      startIst = shiftIstDate(todayIst, -6);
      endIst = todayIst;
    } else if (range === '30d' || range === 'last30days') {
      startIst = shiftIstDate(todayIst, -29);
      endIst = todayIst;
    } else if (range === 'custom' && (dateFromParam || dateToParam)) {
      startIst = dateFromParam || todayIst;
      endIst = dateToParam || startIst;
    }

    const isPrivileged = user.role === 'Admin' || user.role === 'Developer';

    if (!isPostgresConfigured()) {
      return NextResponse.json({
        todayIst,
        startIst,
        endIst,
        callerSummaries: [],
        sessions: [],
      });
    }

    const where: any = {
      istDate: { gte: startIst, lte: endIst },
    };
    if (!isPrivileged) {
      where.userId = user.id;
    } else if (filterUserId) {
      where.userId = filterUserId;
    }

    const [sessions, todaySessions, users, employees] = await Promise.all([
      prisma.employeeSession.findMany({
        where,
        orderBy: { loginAt: 'desc' },
        take: 250,
      }),
      prisma.employeeSession.findMany({
        where: {
          istDate: todayIst,
          ...(!isPrivileged ? { userId: user.id } : {}),
        },
        orderBy: { loginAt: 'asc' },
      }),
      dbRepo.get('authorisedUsers'),
      dbRepo.get('employees'),
    ]);

    const allCallers = (users || [])
      .filter((u: any) => {
        if (!isPrivileged) return u.id === user.id;
        return includeNonCallers ? true : u.role === 'Caller';
      })
      .map((u: any) => {
        const emp = (employees || []).find(
          (e: any) =>
            String(e.email || '').toLowerCase() === String(u.email || '').toLowerCase() ||
            e.id === u.id
        );
        return {
          userId: u.id,
          name: emp?.name || u.name,
          email: u.email,
          role: u.role,
          operationalCompany: emp?.operationalCompany || '',
        };
      });

    const callerSummaries = allCallers
      .filter((c: any) => (isPrivileged ? c.role === 'Caller' : true))
      .map((c: any) => {
        const mine = todaySessions.filter((s) => s.userId === c.userId);
        const activeSession = mine.find((s) => s.status === 'Online') || null;
        const latestSession = [...mine].sort((a, b) => b.loginAt.getTime() - a.loginAt.getTime())[0] || null;
        const callerStatus: 'Online' | 'Inactive' | 'Offline' = activeSession
          ? 'Online'
          : latestSession?.status === 'Inactive'
          ? 'Inactive'
          : 'Offline';

        const firstLoginAt = mine.length > 0 ? mine[0].loginAt.toISOString() : null;
        const allLoginsToday = mine.map((s) => s.loginAt.toISOString());
        const explicitLogouts = mine
          .filter((s) => s.logoutAt)
          .sort((a, b) => (b.logoutAt?.getTime() || 0) - (a.logoutAt?.getTime() || 0));
        const allLogoutsToday = explicitLogouts.map((s) => s.logoutAt!.toISOString());
        const mostRecentLogoutAt =
          explicitLogouts.length > 0 && explicitLogouts[0].logoutAt
            ? explicitLogouts[0].logoutAt.toISOString()
            : null;
        const lastSeenSession = [...mine].sort(
          (a, b) => b.lastActiveAt.getTime() - a.lastActiveAt.getTime()
        )[0];

        const nowMs = Date.now();
        // Merge overlapping active intervals so multiple tabs/devices never double-count active time
        const activeIntervals: Array<[number, number]> = mine.map((s) => {
          const startMs = s.loginAt.getTime();
          const endMs =
            s.status === 'Online'
              ? nowMs
              : s.logoutAt
              ? s.logoutAt.getTime()
              : s.lastActiveAt.getTime();
          return [startMs, Math.max(startMs, endMs)];
        });
        const totalActiveSecToday = mergeIntervalsAndSumSeconds(activeIntervals);

        // Measurable inactive duration: time elapsed after lastActiveAt for Inactive/Interrupted sessions
        const inactiveIntervals: Array<[number, number]> = [];
        for (let i = 0; i < mine.length; i++) {
          const s = mine[i];
          if (s.status === 'Inactive' || s.logoutType === 'inactivity') {
            const inactStart = s.lastActiveAt.getTime();
            const nextLogin = mine[i + 1]?.loginAt.getTime();
            const inactEnd = nextLogin && nextLogin > inactStart ? nextLogin : nowMs;
            if (inactEnd > inactStart) inactiveIntervals.push([inactStart, inactEnd]);
          }
        }
        const totalInactiveSecToday = mergeIntervalsAndSumSeconds(inactiveIntervals);

        return {
          userId: c.userId,
          name: c.name,
          email: c.email,
          role: c.role,
          operationalCompany: c.operationalCompany,
          status: callerStatus,
          activeSessionId: activeSession?.id || null,
          firstLoginAt,
          mostRecentLogoutAt,
          allLoginsToday,
          allLogoutsToday,
          lastSeenAt: lastSeenSession ? lastSeenSession.lastActiveAt.toISOString() : null,
          sessionsToday: mine.length,
          totalActiveSecToday,
          totalInactiveSecToday,
        };
      });

    const nowMs = Date.now();
    const formattedSessions = sessions.map((s) => {
      const liveDur =
        s.status === 'Online'
          ? Math.max(s.durationSec, Math.round((nowMs - s.loginAt.getTime()) / 1000))
          : s.durationSec;
      return {
        id: s.id,
        userId: s.userId,
        employeeName: s.employeeName,
        email: s.email,
        role: s.role,
        loginAt: s.loginAt.toISOString(),
        logoutAt: s.logoutAt ? s.logoutAt.toISOString() : null,
        lastActiveAt: s.lastActiveAt.toISOString(),
        status: s.status,
        logoutType: s.logoutType,
        forcedBy: s.forcedBy || '',
        istDate: s.istDate,
        durationSec: liveDur,
      };
    });

    return NextResponse.json(
      {
        todayIst,
        startIst,
        endIst,
        callerSummaries,
        sessions: formattedSessions,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load session history' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    if (body?.action === 'force_logout') {
      if (body.sessionId) {
        await closeEmployeeSession(String(body.sessionId), 'forced', user.name);
        return NextResponse.json({ success: true });
      }
      if (body.userId && isPostgresConfigured()) {
        const active = await prisma.employeeSession.findMany({
          where: { userId: String(body.userId), status: 'Online' },
          select: { id: true },
        });
        for (const s of active) {
          await closeEmployeeSession(s.id, 'forced', user.name);
        }
        return NextResponse.json({ success: true, closedCount: active.length });
      }
    }
    return NextResponse.json({ error: 'Invalid session action' }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || 'Session action failed' }, { status: 500 });
  }
}
