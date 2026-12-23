import { NextResponse } from 'next/server';
import * as plivo from 'plivo';
import { dbRepo } from '@/db/repo';
import { AETHERX_PUBLIC_CALLER_ID_DISPLAY, getPlivoEnv, validatePlivoWebhookSignature } from './plivo';
import { getAuthorizedPlivoCallerId } from './rbac';

export function getPublicRequestUrl(req: Request): string {
  const url = new URL(req.url);
  const proto = req.headers.get('x-forwarded-proto') || url.protocol.replace(':', '') || 'https';
  const host = req.headers.get('x-forwarded-host') || req.headers.get('host') || url.host;
  return `${proto}://${host}${url.pathname}${url.search}`;
}

export function normalizeDialNumber(raw: string = ''): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('+')) {
    return '+' + trimmed.slice(1).replace(/\D/g, '');
  }
  const digits = trimmed.replace(/\D/g, '');
  // 10-digit Indian mobile/landline -> +91XXXXXXXXXX
  if (digits.length === 10) {
    return `+91${digits}`;
  }
  // 11-digit starting with 0 (e.g. 07506168666 or 08082494157) -> +91XXXXXXXXXX
  if (digits.length === 11 && digits.startsWith('0')) {
    return `+91${digits.slice(1)}`;
  }
  // 12-digit starting with 91 -> +91XXXXXXXXXX
  if (digits.length === 12 && digits.startsWith('91')) {
    return `+${digits}`;
  }
  return `+${digits}`;
}

export async function parsePlivoWebhook(req: Request) {
  const params: Record<string, string> = {};
  const url = new URL(req.url);
  url.searchParams.forEach((v, k) => {
    params[k] = v;
  });

  if (req.method === 'POST') {
    const contentType = req.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const json = await req.json().catch(() => ({}));
      Object.entries(json || {}).forEach(([k, v]) => {
        params[k] = String(v ?? '');
      });
    } else {
      const formData = await req.formData().catch(() => null);
      if (formData) {
        formData.forEach((v, k) => {
          params[k] = v.toString();
        });
      }
    }
  }

  const publicUrl = getPublicRequestUrl(req);
  const sigCheck = validatePlivoWebhookSignature(publicUrl, req.method, req.headers, params);
  const pubParsed = new URL(publicUrl);
  return { params, sigCheck, baseUrl: `${pubParsed.protocol}//${pubParsed.host}` };
}

export function xmlResponse(xmlString: string, status = 200) {
  return new NextResponse(xmlString, {
    status,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export function mapPlivoStatus(rawStatus = '', hangupCause = ''): string {
  const s = `${rawStatus} ${hangupCause}`.toLowerCase();
  if (s.includes('cancel')) return 'Cancelled';
  if (s.includes('busy')) return 'Busy';
  if (s.includes('no_answer') || s.includes('no-answer') || s.includes('timeout')) return 'No Answer';
  if (s.includes('reject') || s.includes('cancel') || s.includes('decline')) return 'Rejected';
  if (s.includes('fail') || s.includes('error') || s.includes('unallocated')) return 'Failed';
  if (s.includes('answer') || s.includes('complete') || s.includes('normal_clearing') || s.includes('in-progress')) {
    return 'Answered/Connected';
  }
  if (/\bring(ing)?\b/.test(s)) return 'Ringing';
  return 'Unavailable';
}

export function normPhone(p: string) {
  return (p || '').replace(/\D/g, '').slice(-10);
}

export function isOurPlivoDid(p?: string): boolean {
  const d = normPhone(p || '');
  if (!d) return false;
  const known = new Set(
    [
      '2269857438',
      '2269874466',
      '2269854754',
      normPhone(process.env.PLIVO_CALLER_ID || ''),
      normPhone(process.env.PLIVO_PHONE_NUMBER || ''),
      normPhone(process.env.PLIVO_CALLER_ID_CALLER2 || ''),
      normPhone(process.env.PLIVO_CALLER_ID_CALLER3 || ''),
    ].filter(Boolean)
  );
  return known.has(d);
}

export async function resolveCallingUser(opts: {
  employeeId?: string;
  agentHint?: string;
  from?: string;
}) {
  const users = (await dbRepo.get('authorisedUsers')) || [];
  if (opts.employeeId) {
    const byId = users.find((u: any) => u.id === opts.employeeId);
    if (byId) return byId;
  }
  const hint = (opts.agentHint || opts.from || '').replace(/^sip:/i, '').split('@')[0];
  const cleanHint = hint.replace(/^aetherx_/, '').replace(/_[A-Z0-9]{10,}$/i, '').toLowerCase();
  return (
    users.find(
      (u: any) =>
        u.name.toLowerCase() === hint.toLowerCase() ||
        (u.email && u.email.split('@')[0].toLowerCase() === cleanHint)
    ) || null
  );
}

function toUtcIso(ts?: string): string {
  if (!ts) return '';
  let s = String(ts).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(s)) {
    s = s.replace(' ', 'T');
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(s)) s += 'Z';
  }
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? ts : d.toISOString();
}

function isRawPhoneOrSip(val: string): boolean {
  const s = (val || '').trim();
  if (!s) return true;
  if (/^sip:/i.test(s) || s.toLowerCase().startsWith('aetherx_')) return true;
  return /^\+?\d{7,}$/.test(s.replace(/[\s()-]/g, ''));
}

function resolveUserByHintOrDid(users: any[], hint?: string, did?: string) {
  const cleanDid = normPhone(did || '');
  if (cleanDid) {
    const byDid = users.find((u: any) => {
      const auth = getAuthorizedPlivoCallerId(u);
      return auth.authorized && auth.allowedCallerIds.some((id) => normPhone(id) === cleanDid) && u.role === 'Caller';
    }) || users.find((u: any) => {
      const auth = getAuthorizedPlivoCallerId(u);
      return auth.authorized && normPhone(auth.callerId) === cleanDid;
    });
    if (byDid) return byDid;
  }
  const rawHint = (hint || '').replace(/^sip:/i, '').split('@')[0];
  const cleanHint = rawHint.replace(/^aetherx_/, '').replace(/_[A-Z0-9]{10,}$/i, '').toLowerCase();
  if (!rawHint || /^\+?\d{7,}$/.test(rawHint)) return null;
  return (
    users.find(
      (u: any) =>
        u.name.toLowerCase() === rawHint.toLowerCase() ||
        (u.email && u.email.split('@')[0].toLowerCase() === cleanHint)
    ) || null
  );
}

export async function upsertPlivoCallRecord(opts: {
  callUuid: string;
  bLegCallUuid?: string;
  from?: string;
  to?: string;
  callerId?: string;
  direction?: 'Outbound' | 'Inbound';
  technicalResult?: string;
  duration?: number;
  startTime?: string;
  answeredTime?: string;
  endTime?: string;
  providerRecordingUrl?: string;
  recordingDuration?: number;
  recordingId?: string;
  recordingFormat?: string;
  recordingTimestamp?: string;
  recordingStatus?: 'Processing' | 'Available' | 'Failed' | 'Not Available';
  agentHint?: string;
  employeeIdHint?: string;
  leadIdHint?: string;
  customerIdHint?: string;
  eventNote?: string;
  preloaded?: {
    existingCalls?: any[];
    users?: any[];
    employees?: any[];
    leads?: any[];
    customers?: any[];
  };
}) {
  const existingCalls = opts.preloaded?.existingCalls ?? (await dbRepo.get('callLogs')) ?? [];
  const users = opts.preloaded?.users ?? (await dbRepo.get('authorisedUsers')) ?? [];
  const employees = opts.preloaded?.employees ?? (await dbRepo.get('employees')) ?? [];
  const nowIso = new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);
  const { phoneNumber } = getPlivoEnv();

  // Accurately infer direction (never misclassify inbound DID calls as Outbound)
  const fromIsSip = /^sip:/i.test(opts.from || '') || (opts.from || '').toLowerCase().startsWith('aetherx_');
  const toIsSip = /^sip:/i.test(opts.to || '') || (opts.to || '').toLowerCase().startsWith('aetherx_');
  const toUserByDid = resolveUserByHintOrDid(users, opts.to, opts.to);
  const fromUserByDid = resolveUserByHintOrDid(users, opts.from, opts.from);

  let inferredDirection: 'Outbound' | 'Inbound' =
    opts.direction ||
    (fromIsSip
      ? 'Outbound'
      : toIsSip || (Boolean(toUserByDid) && !fromUserByDid)
      ? 'Inbound'
      : 'Outbound');

  const isExternalNum = (v?: string) => {
    const s = String(v || '').trim();
    if (!s || /^sip:/i.test(s) || s.toLowerCase().startsWith('aetherx_')) return false;
    return normPhone(s).length >= 7 && !isOurPlivoDid(s);
  };

  let targetPhone = inferredDirection === 'Inbound' ? opts.from || '' : opts.to || '';
  if (inferredDirection === 'Inbound' && !isExternalNum(targetPhone)) {
    targetPhone =
      [opts.from, opts.to, opts.callerId].find((v) => isExternalNum(v)) ||
      (!toIsSip && !fromIsSip ? opts.from || opts.to || '' : '');
  }
  const digits = normPhone(targetPhone);

  let existing = existingCalls.find(
    (c: any) =>
      c.providerCallId === opts.callUuid ||
      (opts.bLegCallUuid && c.providerCallId === opts.bLegCallUuid) ||
      (c.bLegCallUuid && (c.bLegCallUuid === opts.callUuid || (opts.bLegCallUuid && c.bLegCallUuid === opts.bLegCallUuid)))
  );

  // Deduplicate paired A-leg / B-leg webhooks arriving within ±20s for same target phone
  if (!existing && digits) {
    const incomingMs = Date.parse(toUtcIso(opts.startTime) || nowIso);
    existing = existingCalls.find((c: any) => {
      if (normPhone(c.phone) !== digits) return false;
      const existingMs = Date.parse(c.startTime || c.timestamp || '');
      if (!Number.isFinite(existingMs) || !Number.isFinite(incomingMs)) return false;
      return Math.abs(incomingMs - existingMs) <= 20000;
    });
  }

  if (existing?.direction === 'Inbound' && !opts.direction) {
    inferredDirection = 'Inbound';
  }

  const ourDidFromOpts = [opts.to, opts.from, opts.callerId].find((v) => isOurPlivoDid(v));
  const publicCallerId =
    (inferredDirection === 'Inbound'
      ? ourDidFromOpts || (!isExternalNum(opts.to) && !toIsSip ? opts.to : '')
      : opts.callerId || (opts.from && !fromIsSip ? opts.from : '')) ||
    phoneNumber ||
    AETHERX_PUBLIC_CALLER_ID_DISPLAY;

  const leads = opts.preloaded?.leads ?? (await dbRepo.get('leads')) ?? [];
  const customers = opts.preloaded?.customers ?? (await dbRepo.get('customers')) ?? [];

  const matchedLead =
    (opts.leadIdHint && leads.find((l: any) => l.id === opts.leadIdHint)) ||
    leads.find((l: any) => digits && normPhone(l.phone) === digits);

  const matchedCustomer =
    (opts.customerIdHint && customers.find((c: any) => c.id === opts.customerIdHint)) ||
    customers.find((c: any) => digits && normPhone(c.phone) === digits);

  const matchedUser =
    (opts.employeeIdHint && users.find((u: any) => u.id === opts.employeeIdHint)) ||
    (!isRawPhoneOrSip(opts.agentHint || '') && resolveUserByHintOrDid(users, opts.agentHint)) ||
    (inferredDirection === 'Inbound'
      ? resolveUserByHintOrDid(users, opts.to, opts.to) || resolveUserByHintOrDid(users, undefined, opts.callerId)
      : resolveUserByHintOrDid(users, opts.from, opts.from) || resolveUserByHintOrDid(users, undefined, opts.callerId)) ||
    null;

  const matchedEmp =
    (matchedUser && employees.find((e: any) => e.email?.toLowerCase() === matchedUser.email?.toLowerCase())) ||
    (!isRawPhoneOrSip(opts.agentHint || '') &&
      employees.find((e: any) => e.name.toLowerCase() === String(opts.agentHint || '').toLowerCase())) ||
    null;

  const employeeId = opts.employeeIdHint || matchedUser?.id || matchedEmp?.id || '';
  const resolvedName =
    matchedUser?.name ||
    matchedEmp?.name ||
    (!isRawPhoneOrSip(opts.agentHint || '') ? opts.agentHint : '') ||
    'Telecaller';
  const contactName = matchedCustomer?.name || matchedLead?.name || targetPhone || 'External Contact';
  const companyName = matchedCustomer?.company || matchedLead?.company || 'Plivo Voice';
  const operationalCompany =
    matchedLead?.operationalCompany ||
    matchedCustomer?.operationalCompany ||
    matchedUser?.operationalCompany ||
    matchedEmp?.operationalCompany ||
    '';

  if (existing) {
    const updatedRecordingProxy = opts.providerRecordingUrl
      ? `/api/plivo/recordings/${existing.id}`
      : existing.recordingUrl;

    const NON_TERMINAL = new Set(['Initiated', 'Ringing', '']);
    const incomingStatus = opts.technicalResult || '';
    const existingStatus = existing.technicalResult || '';
    const nextStatus =
      !incomingStatus || (NON_TERMINAL.has(incomingStatus) && !NON_TERMINAL.has(existingStatus))
        ? existingStatus
        : incomingStatus;

    const cleanExistingAgent = !isRawPhoneOrSip(existing.agent || '') && existing.agent !== 'Telecaller' ? existing.agent : '';
    const finalDuration =
      nextStatus === 'Answered/Connected'
        ? opts.duration !== undefined && opts.duration > 0
          ? opts.duration
          : existing.duration
        : 0;

    const shouldFixPhone =
      targetPhone &&
      isExternalNum(targetPhone) &&
      (!existing.phone || isOurPlivoDid(existing.phone) || /^sip:/i.test(existing.phone));
    const nextPhone = shouldFixPhone ? targetPhone : existing.phone || targetPhone;
    const nextContact =
      shouldFixPhone && (!existing.contact || isOurPlivoDid(existing.contact) || existing.contact === 'External Contact')
        ? contactName
        : existing.contact;
    const nextCallerId =
      existing.callerId && isOurPlivoDid(existing.callerId)
        ? existing.callerId
        : ourDidFromOpts || existing.callerId || opts.callerId || publicCallerId;

    return await dbRepo.update('callLogs', existing.id, {
      bLegCallUuid: opts.bLegCallUuid || existing.bLegCallUuid || '',
      direction: inferredDirection,
      phone: nextPhone,
      contact: nextContact,
      leadId: existing.leadId || matchedLead?.id || opts.leadIdHint || '',
      customerId: existing.customerId || matchedCustomer?.id || opts.customerIdHint || '',
      employeeId: existing.employeeId || employeeId,
      agent: cleanExistingAgent || resolvedName,
      callerId: nextCallerId,
      operationalCompany: existing.operationalCompany || operationalCompany,
      technicalResult: nextStatus,
      duration: finalDuration,
      startTime: toUtcIso(opts.startTime) || existing.startTime,
      answeredTime: toUtcIso(opts.answeredTime) || existing.answeredTime || '',
      endTime: toUtcIso(opts.endTime) || existing.endTime,
      providerRecordingUrl: opts.providerRecordingUrl || existing.providerRecordingUrl || '',
      recordingUrl: updatedRecordingProxy || '',
      recordingId: opts.recordingId || existing.recordingId || '',
      recordingFormat: opts.recordingFormat || existing.recordingFormat || '',
      recordingTimestamp: opts.recordingTimestamp || existing.recordingTimestamp || '',
      recordingDuration: opts.recordingDuration || existing.recordingDuration || 0,
      recordingStatus: opts.providerRecordingUrl
        ? 'Available'
        : opts.recordingStatus || existing.recordingStatus || 'Processing',
      updatedAt: nowIso,
    });
  }

  const initialStatus = opts.technicalResult || 'Initiated';
  const created = await dbRepo.insert('callLogs', {
    providerCallId: opts.callUuid,
    bLegCallUuid: opts.bLegCallUuid || '',
    provider: 'plivo',
    employeeId,
    leadId: matchedLead?.id || opts.leadIdHint || '',
    customerId: matchedCustomer?.id || opts.customerIdHint || '',
    callerId: publicCallerId,
    operationalCompany,
    contact: contactName,
    company: companyName,
    phone: targetPhone,
    agent: resolvedName,
    direction: inferredDirection,
    technicalResult: initialStatus,
    disposition: 'Pending Classification',
    duration: initialStatus === 'Answered/Connected' ? opts.duration || 0 : 0,
    startTime: toUtcIso(opts.startTime) || nowIso,
    answeredTime: toUtcIso(opts.answeredTime) || '',
    endTime: toUtcIso(opts.endTime) || '',
    timestamp: nowIso,
    providerRecordingUrl: opts.providerRecordingUrl || '',
    recordingUrl: '',
    recordingId: opts.recordingId || '',
    recordingFormat: opts.recordingFormat || '',
    recordingTimestamp: opts.recordingTimestamp || '',
    recordingDuration: opts.recordingDuration || 0,
    recordingStatus: opts.providerRecordingUrl ? 'Available' : opts.recordingStatus || 'Processing',
    date: todayIso,
    followUp: '',
    notes: opts.eventNote || `Plivo Call UUID: ${opts.callUuid}`,
  });

  if (opts.providerRecordingUrl && created?.id) {
    await dbRepo.update('callLogs', created.id, {
      recordingUrl: `/api/plivo/recordings/${created.id}`,
    });
  }

  if (created && opts.preloaded?.existingCalls) {
    opts.preloaded.existingCalls.push(created);
  }

  if (matchedLead) {
    await dbRepo.update('leads', matchedLead.id, {
      lastCalled: todayIso,
      status: matchedLead.status === 'New' || matchedLead.status === 'Assigned' ? 'Attempted' : matchedLead.status,
    });
  }

  return created;
}

export function buildPlivoAnswerXml(opts: {
  to: string;
  callerId?: string;
  baseUrl: string;
  recordCall: boolean;
  isInbound?: boolean;
}) {
  const { phoneNumber } = getPlivoEnv();
  const effectiveCallerId = opts.callerId || phoneNumber;
  const PlivoResponse: any = (plivo as any).Response;
  const response = new PlivoResponse();

  if (opts.recordCall) {
    response.addSpeak('This call may be recorded for quality and compliance purposes.', {
      language: 'en-IN',
    });
    response.addRecord({
      action: `${opts.baseUrl}/api/plivo/webhooks/recording`,
      method: 'POST',
      redirect: false,
      recordSession: true,
      maxLength: 3600,
    });
  }

  const dial = response.addDial({
    callerId: effectiveCallerId,
    action: `${opts.baseUrl}/api/plivo/webhooks/hangup`,
    method: 'POST',
    callbackUrl: `${opts.baseUrl}/api/plivo/webhooks/status`,
    callbackMethod: 'POST',
  });

  if (opts.isInbound) {
    dial.addUser(opts.to);
  } else {
    dial.addNumber(normalizeDialNumber(opts.to));
  }

  return response.toXML();
}
