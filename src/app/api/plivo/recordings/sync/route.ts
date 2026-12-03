import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { crmDb } from '@/db';
import { fetchPlivoRecordingsForCall } from '@/lib/plivo';

export const dynamic = 'force-dynamic';

export async function POST() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
  const calls = crmDb.get('callLogs') || [];
  const candidates = calls
    .filter((c: any) => {
      if (c.providerRecordingUrl) return false;
      if (!c.providerCallId || String(c.providerCallId).startsWith('plivo-')) return false;
      if (!isPrivileged && c.employeeId !== user.id && c.agent !== user.name) return false;
      return true;
    })
    .slice(0, 15);

  let syncedCount = 0;
  for (const call of candidates) {
    const found =
      (await fetchPlivoRecordingsForCall(call.providerCallId)) ||
      (call.bLegCallUuid ? await fetchPlivoRecordingsForCall(call.bLegCallUuid) : null);

    if (found?.recordingUrl) {
      crmDb.update('callLogs', call.id, {
        providerRecordingUrl: found.recordingUrl,
        recordingUrl: `/api/plivo/recordings/${call.id}`,
        recordingDuration: found.recordingDuration || call.recordingDuration || 0,
        recordingStatus: 'available',
      });
      syncedCount++;
    }
  }

  return NextResponse.json({
    success: true,
    checked: candidates.length,
    synced: syncedCount,
  });
}
