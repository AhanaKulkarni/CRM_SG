import { NextResponse } from 'next/server';
import { mapPlivoStatus, parsePlivoWebhook, upsertPlivoCallRecord } from '@/lib/plivoWebhook';

export async function POST(req: Request) {
  const { params, sigCheck } = await parsePlivoWebhook(req);
  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || 'Invalid Plivo signature' }, { status: 403 });
  }

  const callUuid = params.CallUUID || params.DialBLegUUID || '';
  if (!callUuid) {
    return NextResponse.json({ ignored: true, reason: 'Missing CallUUID' });
  }
  const hasBLegInfo = Boolean(params.DialBLegStatus || params.DialBLegHangupCause);
  const mapped = hasBLegInfo
    ? mapPlivoStatus(
        params.DialBLegStatus || params.CallStatus || params.Event || '',
        params.DialBLegHangupCause || params.HangupCause || ''
      )
    : mapPlivoStatus(
        params.CallStatus || params.Event || '',
        params.HangupCause || ''
      );
  const rawDuration = Number(params.DialBLegDuration || params.BillDuration || params.Duration || 0);

  const call = await upsertPlivoCallRecord({
    callUuid,
    bLegCallUuid: params.DialBLegUUID || '',
    from: params.From,
    to: params.To,
    technicalResult: mapped,
    duration: mapped === 'Answered/Connected' ? rawDuration : 0,
    startTime: params.StartTime,
    answeredTime:
      mapped === 'Answered/Connected'
        ? params.DialBLegAnswerTime || params.AnswerTime || new Date().toISOString()
        : undefined,
    endTime: params.EndTime,
  });

  return NextResponse.json({ success: true, callId: call?.id, status: mapped });
}
