import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { getAuthorizedPlivoCallerId } from '@/lib/rbac';
import { isPostgresConfigured, prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const user = await getSessionUser();
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const [calls, notifications] = isPostgresConfigured()
      ? await Promise.all([
          prisma.callLog.findMany({
            where: { direction: 'Inbound', technicalResult: 'Ringing' },
            orderBy: { createdAt: 'desc' },
            take: 15,
          }),
          prisma.notification.findMany({
            where: { read: false },
            orderBy: { createdAt: 'desc' },
            take: 25,
          }),
        ])
      : await Promise.all([
          dbRepo.get('callLogs'),
          dbRepo.get('notifications'),
        ]);

  const auth = getAuthorizedPlivoCallerId(user);
  const myDidDigits = auth.authorized ? String(auth.callerId).replace(/\D/g, '').slice(-10) : '';
  const now = Date.now();

  const ringingCalls = (calls || []).filter((c: any) => {
    if (String(c.direction || '').toLowerCase() !== 'inbound') return false;
    if (String(c.technicalResult || '').toLowerCase() !== 'ringing') return false;
    const t = Date.parse(c.startTime || c.timestamp || c.createdAt || '');
    if (!Number.isFinite(t) || now - t > 90_000) return false;
    if (user.role === 'Admin' || user.role === 'Developer') return true;
    return (
      c.employeeId === user.id ||
      c.agent === user.name ||
      (myDidDigits && String(c.callerId || '').replace(/\D/g, '').slice(-10) === myDidDigits)
    );
  });

  const unreadIncomingNotifications = (notifications || []).filter((n: any) => {
    if (n.read) return false;
    const t = String(n.type || '');
    if (user.role === 'Admin' || user.role === 'Developer') {
      return t.startsWith('incoming_call:');
    }
    return t === `incoming_call:${user.id}`;
  });

    return NextResponse.json(
      {
        ringingCalls,
        unreadIncomingNotifications,
      },
      { headers: { 'Cache-Control': 'no-store, no-cache, must-revalidate, max-age=0' } }
    );
  } catch (error: any) {
    return NextResponse.json({ ringingCalls: [], unreadIncomingNotifications: [], error: error?.message });
  }
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const notificationId = String(body?.notificationId || '').trim();
  if (!notificationId) {
    return NextResponse.json({ error: 'notificationId is required' }, { status: 400 });
  }

  const notifications = (await dbRepo.get('notifications')) || [];
  const target = notifications.find((n: any) => n.id === notificationId);
  if (!target) {
    return NextResponse.json({ error: 'Notification not found' }, { status: 404 });
  }

  const t = String(target.type || '');
  if (user.role === 'Caller' && t.startsWith('incoming_call:') && t !== `incoming_call:${user.id}`) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const updated = await dbRepo.update('notifications', notificationId, { read: true });
  return NextResponse.json({ success: true, notification: updated });
}
