import { NextResponse } from 'next/server';
import { dbRepo } from '@/db/repo';
import {
  buildPlivoAnswerXml,
  normPhone,
  parsePlivoWebhook,
  upsertPlivoCallRecord,
  xmlResponse,
} from '@/lib/plivoWebhook';
import { getAuthorizedPlivoCallerId } from '@/lib/rbac';

async function handleInbound(req: Request) {
  const { params, sigCheck, baseUrl } = await parsePlivoWebhook(req);
  if (!sigCheck.valid) {
    return NextResponse.json({ error: sigCheck.reason || 'Invalid Plivo signature' }, { status: 403 });
  }

  const callUuid = params.CallUUID || `plivo-in-${Date.now()}`;
  const from = params.From || '';
  const to = params.To || '';
  const toDigits = normPhone(to);
  const recordCall = params.Record === 'true';

  const users = (await dbRepo.get('authorisedUsers')) || [];
  // Route inbound call to the specific Caller whose assigned Plivo number was dialed
  let targetUser = users.find((u: any) => {
    if (u.role !== 'Caller' || u.status !== 'Active') return false;
    const auth = getAuthorizedPlivoCallerId(u);
    return auth.authorized && toDigits && normPhone(auth.callerId) === toDigits;
  });

  if (!targetUser) {
    targetUser = users.find((u: any) => u.role === 'Caller' && u.status === 'Active') || users[0];
  }

  const cleanId = (targetUser?.email || 'caller1@startappguru')
    .split('@')[0]
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
  const endpointUser = `aetherx_${cleanId}`;

  const callRecord = await upsertPlivoCallRecord({
    callUuid,
    from,
    to,
    callerId: to,
    direction: 'Inbound',
    technicalResult: 'Ringing',
    agentHint: targetUser?.name || endpointUser,
    employeeIdHint: targetUser?.id || '',
  });

  // Persist targeted in-app notification for the assigned caller (strictly scoped by targetUser.id)
  if (targetUser?.id) {
    const nowIso = new Date().toISOString();
    const callerLabel = callRecord?.contact && callRecord.contact !== 'External Contact' ? callRecord.contact : from || 'External Caller';
    await dbRepo.insert('notifications', {
      title: `Incoming call for ${targetUser.name}`,
      body: `From ${callerLabel} on ${to || 'Plivo DID'}`,
      type: `incoming_call:${targetUser.id}`,
      read: false,
      time: nowIso,
    });
    await dbRepo.insert('activityLogs', {
      who: targetUser.name,
      what: 'incoming Plivo call ringing from',
      target: callerLabel,
      type: 'call',
      time: nowIso,
    });
  }

  const xml = buildPlivoAnswerXml({
    to: endpointUser,
    callerId: to || undefined,
    baseUrl,
    recordCall,
    isInbound: true,
  });

  return xmlResponse(xml);
}

export async function POST(req: Request) {
  return handleInbound(req);
}

export async function GET(req: Request) {
  return handleInbound(req);
}
