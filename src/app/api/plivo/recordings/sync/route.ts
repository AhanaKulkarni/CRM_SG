import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { fetchPlivoRecordingsForCall, listAllPlivoCalls, listAllPlivoRecordings } from '@/lib/plivo';
import { mapPlivoStatus, normPhone, resolveCallingUser, upsertPlivoCallRecord } from '@/lib/plivoWebhook';
import { getAuthorizedPlivoCallerId } from '@/lib/rbac';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
  let calls = (await dbRepo.get('callLogs')) || [];

  // Single-call targeted retry (for Processing / Failed recordings)
  if (body?.callId) {
    const target = calls.find((c: any) => c.id === body.callId || c.providerCallId === body.callId);
    if (!target) {
      return NextResponse.json({ error: 'Call not found' }, { status: 404 });
    }
    const found =
      (await fetchPlivoRecordingsForCall(target.providerCallId)) ||
      (target.bLegCallUuid ? await fetchPlivoRecordingsForCall(target.bLegCallUuid) : null);
    if (found?.recordingUrl) {
      const updated = await dbRepo.update('callLogs', target.id, {
        providerRecordingUrl: found.recordingUrl,
        recordingUrl: `/api/plivo/recordings/${target.id}`,
        recordingId: found.recordingId || target.recordingId || '',
        recordingFormat: found.recordingFormat || 'mp3',
        recordingTimestamp: found.recordingTimestamp || new Date().toISOString(),
        recordingDuration: found.recordingDuration || target.recordingDuration || 0,
        recordingStatus: 'Available',
      });
      return NextResponse.json({ success: true, synced: 1, call: updated, status: 'Available' });
    }
    const tr = String(target.technicalResult || '').toLowerCase();
    const isConnected = tr === 'answered/connected' || tr === 'completed';
    const dur = Number(target.duration || target.recordingDuration || 0);
    const endedAt = Date.parse(target.endTime || target.startTime || target.timestamp || '');
    const isRecent = Number.isFinite(endedAt) && Date.now() - endedAt < 3 * 60 * 1000;
    const nextStatus = target.providerRecordingUrl
      ? 'Available'
      : !isConnected || dur <= 1
      ? 'Not Available'
      : isRecent
      ? 'Processing'
      : 'Failed';
    await dbRepo.update('callLogs', target.id, { recordingStatus: nextStatus });
    return NextResponse.json({ success: true, synced: 0, status: nextStatus });
  }

  let recoveredCalls = 0;

  // Full paginated historical backfill for Admin/Developer (or when backfill=true)
  if (isPrivileged && body?.backfill !== false) {
    const [plivoCalls, plivoRecs] = await Promise.all([
      listAllPlivoCalls(5),
      listAllPlivoRecordings(10),
    ]);

    const recByCallUuid = new Map(plivoRecs.map((r) => [r.callUuid, r]));
    const users = (await dbRepo.get('authorisedUsers')) || [];

    // Identify A-legs (sip:aetherx_...) so paired B-legs for the same call are not duplicated
    const sipALegs = plivoCalls.filter((c) => c.fromNumber.toLowerCase().startsWith('sip:'));

    for (const pc of plivoCalls) {
      const alreadyExists = calls.some(
        (existing: any) =>
          existing.providerCallId === pc.callUuid ||
          (existing.bLegCallUuid && existing.bLegCallUuid === pc.callUuid)
      );
      if (alreadyExists) continue;

      const isBLegOfSip =
        !pc.fromNumber.toLowerCase().startsWith('sip:') &&
        pc.callDirection === 'outbound' &&
        sipALegs.some((a) => {
          const sameTo = normPhone(a.toNumber) && normPhone(a.toNumber) === normPhone(pc.toNumber);
          const tA = Date.parse(a.endTime || a.initiationTime || '');
          const tB = Date.parse(pc.endTime || pc.initiationTime || '');
          return sameTo && Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tA - tB) <= 15000;
        });
      if (isBLegOfSip) continue;

      const isInbound =
        !pc.fromNumber.toLowerCase().startsWith('sip:') &&
        (pc.callDirection === 'inbound' || pc.toNumber.toLowerCase().startsWith('sip:'));

      let callingUser = await resolveCallingUser({
        from: isInbound ? pc.toNumber : pc.fromNumber,
      });
      if (!callingUser) {
        const lookupNumber = isInbound ? pc.toNumber : pc.fromNumber;
        const lookupDigits = normPhone(lookupNumber || '');
        callingUser =
          users.find((u: any) => {
            if (u.role !== 'Caller') return false;
            const auth = getAuthorizedPlivoCallerId(u);
            return auth.authorized && lookupDigits && normPhone(auth.callerId) === lookupDigits;
          }) || null;
      }

      const callerAuth = callingUser ? getAuthorizedPlivoCallerId(callingUser) : null;
      const rec = recByCallUuid.get(pc.callUuid);
      const isAnswered = pc.callState.toUpperCase() === 'ANSWER';
      const mappedStatus = isAnswered ? 'Answered/Connected' : mapPlivoStatus(pc.callState);

      await upsertPlivoCallRecord({
        callUuid: pc.callUuid,
        from: pc.fromNumber,
        to: pc.toNumber,
        callerId: callerAuth?.authorized
          ? callerAuth.callerId
          : isInbound
          ? pc.toNumber
          : pc.fromNumber.startsWith('sip:')
          ? ''
          : pc.fromNumber,
        direction: isInbound ? 'Inbound' : 'Outbound',
        technicalResult: mappedStatus,
        duration: isAnswered ? pc.billDuration || pc.callDuration : 0,
        startTime: pc.initiationTime || pc.endTime || undefined,
        answeredTime: pc.answerTime || undefined,
        endTime: pc.endTime || undefined,
        providerRecordingUrl: rec?.recordingUrl,
        recordingDuration: rec?.recordingDuration,
        recordingId: rec?.recordingId,
        recordingFormat: rec?.recordingFormat,
        recordingTimestamp: rec?.addTime,
        recordingStatus: rec ? 'Available' : isAnswered ? 'Not Available' : 'Not Available',
        agentHint: callingUser?.name,
        employeeIdHint: callingUser?.id,
        eventNote: `Recovered from Plivo CDR (${pc.callUuid})`,
      });
      recoveredCalls++;
    }

    if (recoveredCalls > 0) {
      calls = (await dbRepo.get('callLogs')) || [];
    }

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
      recoveredCalls,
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
