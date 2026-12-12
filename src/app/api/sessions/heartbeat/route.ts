import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { touchEmployeeSession } from '@/lib/employeeSessions';

export const dynamic = 'force-dynamic';

export async function POST() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const res = await touchEmployeeSession((user as any).sid);
  if (res.forced) {
    return NextResponse.json({ error: 'Session ended by Administrator' }, { status: 401 });
  }
  return NextResponse.json({ success: true, timestamp: new Date().toISOString() });
}
