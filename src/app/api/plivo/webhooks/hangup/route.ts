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
  const duration = Number(params.DialBLegDuration || params.Duration || params.BillDuration || 0);
  const technicalResult = mapPlivoStatus(
    params.CallStatus || params.DialBLegStatus || '',
    params.HangupCause || params.DialBLegHangupCause || ''
  );

  const call = await upsertPlivoCallRecord({
    callUuid,
    bLegCallUuid: params.DialBLegUUID || '',
    from: params.From,
    to: params.To,
    technicalResult,
    duration,
    startTime: params.StartTime,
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
