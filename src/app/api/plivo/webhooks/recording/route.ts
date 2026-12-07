import { NextResponse } from 'next/server';
import { parsePlivoWebhook, upsertPlivoCallRecord } from '@/lib/plivoWebhook';

export async function POST(req: Request) {
  const { params, sigCheck } = await parsePlivoWebhook(req);
  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || 'Invalid Plivo signature' }, { status: 403 });
  }

  const callUuid = params.CallUUID || params.DialBLegUUID || '';
  if (!callUuid) {
    return NextResponse.json({ ignored: true, reason: 'Missing CallUUID' });
  }
  const providerRecordingUrl = params.RecordUrl || params.RecordingUrl || '';
  const recordingDuration = Number(
    params.RecordingDurationMs
      ? Math.round(Number(params.RecordingDurationMs) / 1000)
      : params.RecordingDuration || 0
  );
  const recordingId = params.RecordingID || params.RecordId || '';
  const recordingFormat = params.RecordingFormat || 'mp3';
  const recordingTimestamp = params.RecordingStartMs
    ? new Date(Number(params.RecordingStartMs)).toISOString()
    : new Date().toISOString();

  const call = await upsertPlivoCallRecord({
    callUuid,
    bLegCallUuid: params.DialBLegUUID || '',
    from: params.From,
    to: params.To,
    providerRecordingUrl,
    recordingDuration,
    recordingId,
    recordingFormat,
    recordingTimestamp,
    recordingStatus: providerRecordingUrl ? 'Available' : 'Failed',
  });

  return NextResponse.json({
    success: true,
    callId: call?.id,
    recordingId,
    recordingAvailable: Boolean(providerRecordingUrl),
  });
}
