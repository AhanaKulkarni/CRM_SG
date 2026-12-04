import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { fetchPlivoRecordingsForCall, listAllPlivoRecordings } from '@/lib/plivo';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
  const calls = (await dbRepo.get('callLogs')) || [];

  // Full paginated historical backfill for Admin/Developer (or when backfill=true)
  if (isPrivileged && body?.backfill !== false) {
    const plivoRecs = await listAllPlivoRecordings(10);
    let synced = 0;
    let alreadyLinked = 0;
    const unmatchedRecordings: Array<{
      recordingId: string;
      callUuid: string;
      duration: number;
      format: string;
      addTime: string;
    }> = [];

    for (const rec of plivoRecs) {
      const matchedCall = calls.find(
        (c: any) =>
          c.providerCallId === rec.callUuid ||
          (c.bLegCallUuid && c.bLegCallUuid === rec.callUuid)
      );

      if (!matchedCall) {
        unmatchedRecordings.push({
          recordingId: rec.recordingId,
          callUuid: rec.callUuid,
          duration: rec.recordingDuration,
          format: rec.recordingFormat,
          addTime: rec.addTime,
        });
        continue;
      }

      if (matchedCall.providerRecordingUrl && matchedCall.recordingId === rec.recordingId) {
        alreadyLinked++;
        continue;
      }

      await dbRepo.update('callLogs', matchedCall.id, {
        providerRecordingUrl: rec.recordingUrl,
        recordingUrl: `/api/plivo/recordings/${matchedCall.id}`,
        recordingId: rec.recordingId || matchedCall.recordingId || '',
        recordingFormat: rec.recordingFormat || matchedCall.recordingFormat || 'mp3',
        recordingTimestamp: rec.addTime || matchedCall.recordingTimestamp || '',
        recordingDuration: rec.recordingDuration || matchedCall.recordingDuration || 0,
        recordingStatus: 'Available',
      });
      synced++;
    }

    return NextResponse.json({
      success: true,
      mode: 'backfill',
      totalFetched: plivoRecs.length,
      synced,
      alreadyLinked,
      unmatchedCount: unmatchedRecordings.length,
      unmatchedRecordings,
    });
  }

  // Caller-scoped per-call sync
  const candidates = calls
    .filter((c: any) => {
      if (c.providerRecordingUrl) return false;
      if (!c.providerCallId || String(c.providerCallId).startsWith('plivo-')) return false;
      if (!isPrivileged && c.employeeId !== user.id && c.agent !== user.name) return false;
      return true;
    })
    .slice(0, 20);

  let syncedCount = 0;
  for (const call of candidates) {
    const found =
      (await fetchPlivoRecordingsForCall(call.providerCallId)) ||
      (call.bLegCallUuid ? await fetchPlivoRecordingsForCall(call.bLegCallUuid) : null);

    if (found?.recordingUrl) {
      await dbRepo.update('callLogs', call.id, {
        providerRecordingUrl: found.recordingUrl,
        recordingUrl: `/api/plivo/recordings/${call.id}`,
        recordingId: found.recordingId || call.recordingId || '',
        recordingFormat: found.recordingFormat || 'mp3',
        recordingTimestamp: found.recordingTimestamp || new Date().toISOString(),
        recordingDuration: found.recordingDuration || call.recordingDuration || 0,
        recordingStatus: 'Available',
      });
      syncedCount++;
    }
  }

  return NextResponse.json({
    success: true,
    mode: 'incremental',
    checked: candidates.length,
    synced: syncedCount,
    unmatchedCount: 0,
    unmatchedRecordings: [],
  });
}
