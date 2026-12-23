import { NextResponse } from 'next/server';
import * as plivo from 'plivo';
import { dbRepo } from '@/db/repo';
import { mapPlivoStatus, parsePlivoWebhook, upsertPlivoCallRecord, xmlResponse } from '@/lib/plivoWebhook';

export async function POST(req: Request) {
  const { params, sigCheck } = await parsePlivoWebhook(req);
  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || 'Invalid Plivo signature' }, { status: 403 });
  }

  const callUuid = params.CallUUID || params.DialBLegUUID || '';
  if (!callUuid) {
    const PlivoResponse: any = (plivo as any).Response;
    const response = new PlivoResponse();
    return xmlResponse(response.toXML());
  }
  const bLegDuration = Number(params.DialBLegDuration || 0);
  const rawDuration = Number(params.DialBLegDuration || params.BillDuration || params.Duration || 0);
  const hasBLegInfo = Boolean(params.DialBLegStatus || params.DialBLegHangupCause);
  const technicalResult = hasBLegInfo
    ? mapPlivoStatus(
        params.DialBLegStatus || params.CallStatus || '',
        params.DialBLegHangupCause || params.HangupCause || ''
      )
    : mapPlivoStatus(params.CallStatus || '', params.HangupCause || '');
  const duration = technicalResult === 'Answered/Connected' ? (hasBLegInfo ? bLegDuration : rawDuration) : 0;

  const call = await upsertPlivoCallRecord({
    callUuid,
    bLegCallUuid: params.DialBLegUUID || '',
    from: params.From,
    to: params.To,
    technicalResult,
    duration,
    startTime: params.StartTime,
    answeredTime:
      technicalResult === 'Answered/Connected'
        ? params.DialBLegAnswerTime || params.AnswerTime || undefined
        : undefined,
    endTime: params.EndTime || new Date().toISOString(),
  });

  await dbRepo.insert('activityLogs', {
    who: call?.agent || 'Telecaller',
    what: `completed Plivo call (${technicalResult}) with`,
    target: call?.company || call?.phone || 'Contact',
    type: 'call',
    time: new Date().toISOString(),
  });

  // <Dial action="..."> expects valid Plivo XML (<Response/>)
  const PlivoResponse: any = (plivo as any).Response;
  const response = new PlivoResponse();
  return xmlResponse(response.toXML());
}
