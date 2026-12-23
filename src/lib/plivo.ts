import crypto from 'crypto';
import * as plivo from 'plivo';

const plivoAny: any = plivo;

export const AETHERX_PUBLIC_CALLER_ID = '+912269857438';
export const AETHERX_PUBLIC_CALLER_ID_DISPLAY = '+91 22 6985 7438';

export interface PlivoEnvStatus {
  configured: boolean;
  hasAuthId: boolean;
  hasAuthToken: boolean;
  hasAppId: boolean;
  hasPhoneNumber: boolean;
  hasWebhookSecret: boolean;
  phoneNumber: string;
}

export function getPlivoEnv() {
  return {
    authId: (process.env.PLIVO_AUTH_ID || '').trim(),
    authToken: (process.env.PLIVO_AUTH_TOKEN || '').trim(),
    applicationId: (process.env.PLIVO_APPLICATION_ID || '').trim(),
    phoneNumber: (process.env.PLIVO_CALLER_ID || process.env.PLIVO_PHONE_NUMBER || AETHERX_PUBLIC_CALLER_ID).trim(),
    webhookSecret: (process.env.PLIVO_PUBLIC_WEBHOOK_SECRET || '').trim(),
  };
}

export function getPlivoEnvStatus(): PlivoEnvStatus {
  const { authId, authToken, applicationId, phoneNumber, webhookSecret } = getPlivoEnv();
  const hasAuthId = Boolean(authId);
  const hasAuthToken = Boolean(authToken);
  const hasAppId = Boolean(applicationId);
  const hasPhoneNumber = Boolean(phoneNumber);
  const hasWebhookSecret = Boolean(webhookSecret);

  return {
    configured: hasAuthId && hasAuthToken && hasAppId && hasPhoneNumber,
    hasAuthId,
    hasAuthToken,
    hasAppId,
    hasPhoneNumber,
    hasWebhookSecret,
    phoneNumber: phoneNumber === AETHERX_PUBLIC_CALLER_ID ? AETHERX_PUBLIC_CALLER_ID_DISPLAY : phoneNumber,
  };
}

export function getPlivoClient() {
  const { authId, authToken } = getPlivoEnv();
  if (!authId || !authToken) {
    throw new Error('Plivo credentials (PLIVO_AUTH_ID / PLIVO_AUTH_TOKEN) are not configured on the server.');
  }
  return new plivo.Client(authId, authToken);
}

export async function verifyPlivoConnection() {
  const envStatus = getPlivoEnvStatus();
  const { authId, authToken, applicationId, phoneNumber } = getPlivoEnv();

  if (!authId || !authToken) {
    return {
      connected: false,
      error: 'Missing PLIVO_AUTH_ID or PLIVO_AUTH_TOKEN in server environment.',
      envStatus,
      account: null,
      application: null,
      number: null,
      endpoints: [],
      compliance: {
        indiaRegion: false,
        kycVerified: false,
        numberVerified: false,
        appVerified: false,
        webhookVerified: envStatus.hasWebhookSecret,
      },
    };
  }

  try {
    const client: any = new plivo.Client(authId, authToken);
    const account = await client.accounts.get();

    let application: any = null;
    let appError: string | null = null;
    if (applicationId) {
      try {
        application = await client.applications.get(applicationId);
      } catch (e: any) {
        appError = e?.message || 'Application ID not found';
      }
    }

    let numberInfo: any = null;
    let numberError: string | null = null;
    if (phoneNumber) {
      try {
        const cleanNum = phoneNumber.replace(/[^\d]/g, '');
        numberInfo = await client.numbers.get(cleanNum);
      } catch (e: any) {
        numberError = e?.message || 'Number not found in Plivo account';
      }
    }

    let endpoints: any[] = [];
    try {
      const epList: any = await client.endpoints.list({ limit: 20 });
      endpoints = Array.isArray(epList) ? epList : epList?.objects || [];
    } catch {
      endpoints = [];
    }

    const isIndiaNumber = Boolean(
      phoneNumber.startsWith('+91') ||
        phoneNumber.startsWith('91') ||
        numberInfo?.country === 'India' ||
        numberInfo?.region?.toLowerCase?.().includes('india')
    );

    return {
      connected: true,
      error: null,
      envStatus,
      account: {
        name: account?.name || 'Plivo Account',
        accountType: account?.accountType || 'standard',
        cashCredits: account?.cashCredits || '0.00',
        city: account?.city || '',
        state: account?.state || '',
        timezone: account?.timezone || 'Asia/Kolkata',
      },
      application: application
        ? {
            appName: application.appName,
            answerUrl: application.answerUrl,
            hangupUrl: application.hangupUrl,
            enabled: application.enabled,
          }
        : null,
      appError,
      number: numberInfo
        ? {
            number: numberInfo.number || phoneNumber,
            type: numberInfo.type || numberInfo.numberType || 'local',
            voiceEnabled: Boolean(numberInfo.voiceEnabled),
            country: numberInfo.country || (isIndiaNumber ? 'India' : 'Global'),
            region: numberInfo.region || '',
          }
        : null,
      numberError,
      endpoints: endpoints.map((ep: any) => ({
        username: ep.username,
        alias: ep.alias,
      })),
      compliance: {
        indiaRegion: isIndiaNumber || (account?.timezone || '').includes('Kolkata'),
        kycVerified: account?.accountType === 'standard',
        numberVerified: Boolean(numberInfo && numberInfo.voiceEnabled),
        appVerified: Boolean(application && application.enabled !== false),
        webhookVerified: envStatus.hasWebhookSecret,
      },
    };
  } catch (err: any) {
    return {
      connected: false,
      error: err?.message || 'Failed to authenticate with Plivo API.',
      envStatus,
      account: null,
      application: null,
      number: null,
      endpoints: [],
      compliance: {
        indiaRegion: false,
        kycVerified: false,
        numberVerified: false,
        appVerified: false,
        webhookVerified: envStatus.hasWebhookSecret,
      },
    };
  }
}

export async function createBrowserAccessToken(username: string, uid?: string) {
  const { authId, authToken, applicationId } = getPlivoEnv();
  if (!authId || !authToken) {
    throw new Error('Plivo credentials are not configured on the server.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expiresIn = 3600;

  try {
    const client: any = new plivo.Client(authId, authToken);
    if (client?.token?.create) {
      const apiRes = await client.token.create(authId, {
        sub: username,
        ...(applicationId ? { app: applicationId } : {}),
        nbf: nowSec - 60,
        exp: nowSec + expiresIn,
        incoming_allow: true,
        outgoing_allow: true,
      });
      if (apiRes?.token) {
        return {
          token: apiRes.token as string,
          username,
          expiresIn,
        };
      }
    }
  } catch {
    // Fall back to local HS256 JWT signing below
  }

  const tokenNonce = crypto.randomBytes(4).toString('hex');
  const header = {
    alg: 'HS256',
    typ: 'JWT',
    cty: 'plivo;v=1',
  };
  const payload = {
    jti: `${uid || username}-${nowSec}-${tokenNonce}`,
    iss: authId,
    sub: username,
    ...(applicationId ? { app: applicationId } : {}),
    nbf: nowSec - 60,
    exp: nowSec + expiresIn,
    per: {
      voice: {
        incoming_allow: true,
        outgoing_allow: true,
      },
    },
  };

  const b64 = (obj: any) => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const signingInput = `${b64(header)}.${b64(payload)}`;
  const signature = crypto
    .createHmac('sha256', authToken)
    .update(signingInput)
    .digest('base64url');

  return {
    token: `${signingInput}.${signature}`,
    username,
    expiresIn,
  };
}

export function validatePlivoWebhookSignature(
  fullUrl: string,
  method: string,
  headers: Headers,
  params: Record<string, any>
): { valid: boolean; reason?: string } {
  const { authToken, webhookSecret } = getPlivoEnv();
  const secret = webhookSecret || authToken;

  if (!secret) {
    return { valid: false, reason: 'Server Plivo webhook secret / auth token not configured' };
  }

  const sigV3 = headers.get('x-plivo-signature-v3');
  const nonceV3 = headers.get('x-plivo-signature-v3-nonce');
  const sigV2 = headers.get('x-plivo-signature-v2');
  const nonceV2 = headers.get('x-plivo-signature-v2-nonce');

  try {
    if (sigV3 && nonceV3) {
      const ok = Boolean(plivo.validateV3Signature(method, fullUrl, nonceV3, secret, sigV3, params));
      return { valid: ok, reason: ok ? undefined : 'Invalid Plivo V3 signature' };
    }
    if (sigV2 && nonceV2) {
      const ok = Boolean(plivo.validateSignature(fullUrl, nonceV2, sigV2, secret));
      return { valid: ok, reason: ok ? undefined : 'Invalid Plivo V2 signature' };
    }
    return { valid: false, reason: 'Missing Plivo signature headers' };
  } catch (e: any) {
    return { valid: false, reason: e?.message || 'Signature verification error' };
  }
}

export async function fetchPlivoRecordingStream(recordingUrl: string, rangeHeader?: string | null): Promise<Response> {
  const { authId, authToken } = getPlivoEnv();
  const headers: Record<string, string> = {};
  if (authId && authToken && recordingUrl.includes('plivo.com')) {
    headers['Authorization'] = `Basic ${Buffer.from(`${authId}:${authToken}`).toString('base64')}`;
  }
  if (rangeHeader) {
    headers['Range'] = rangeHeader;
  }
  return fetch(recordingUrl, { headers, cache: 'no-store' });
}

export async function fetchPlivoRecordingsForCall(callUuid: string): Promise<{
  recordingUrl: string;
  recordingDuration: number;
  recordingId: string;
  recordingFormat: string;
  recordingTimestamp: string;
} | null> {
  const cleanUuid = (callUuid || '').trim();
  if (!cleanUuid || cleanUuid.startsWith('plivo-')) return null;

  const { authId, authToken } = getPlivoEnv();
  if (!authId || !authToken) return null;

  try {
    const client: any = new plivo.Client(authId, authToken);
    const res: any = await client.recordings.list({ callUuid: cleanUuid, limit: 5 });
    const list: any[] = Array.isArray(res) ? res : res?.objects || [];
    const rec = list[0];
    if (!rec?.recordingUrl) return null;
    return {
      recordingUrl: rec.recordingUrl,
      recordingDuration: Number(rec.recordingDurationMs ? Math.round(rec.recordingDurationMs / 1000) : rec.recordingDuration || 0),
      recordingId: rec.recordingId || '',
      recordingFormat: rec.recordingFormat || 'mp3',
      recordingTimestamp: rec.addTime || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function listAllPlivoRecordings(maxPages = 10): Promise<
  Array<{
    recordingId: string;
    callUuid: string;
    recordingUrl: string;
    recordingDuration: number;
    recordingFormat: string;
    addTime: string;
  }>
> {
  const { authId, authToken } = getPlivoEnv();
  if (!authId || !authToken) return [];

  const client: any = new plivo.Client(authId, authToken);
  const all: Array<{
    recordingId: string;
    callUuid: string;
    recordingUrl: string;
    recordingDuration: number;
    recordingFormat: string;
    addTime: string;
  }> = [];

  const limit = 20;
  for (let page = 0; page < maxPages; page++) {
    const offset = page * limit;
    const res: any = await client.recordings.list({ limit, offset });
    const objects: any[] = Array.isArray(res) ? res : res?.objects || [];
    if (objects.length === 0) break;

    for (const rec of objects) {
      if (!rec?.recordingUrl || !rec?.callUuid) continue;
      all.push({
        recordingId: rec.recordingId || '',
        callUuid: rec.callUuid,
        recordingUrl: rec.recordingUrl,
        recordingDuration: Number(
          rec.recordingDurationMs ? Math.round(rec.recordingDurationMs / 1000) : rec.recordingDuration || 0
        ),
        recordingFormat: rec.recordingFormat || 'mp3',
        addTime: rec.addTime || '',
      });
    }

    if (objects.length < limit) break;
  }

  return all;
}

export async function listAllPlivoCalls(maxPages = 5): Promise<
  Array<{
    callUuid: string;
    parentCallUuid: string;
    fromNumber: string;
    toNumber: string;
    callDirection: 'inbound' | 'outbound';
    callState: string;
    hangupCause: string;
    callDuration: number;
    billDuration: number;
    initiationTime: string;
    answerTime: string;
    endTime: string;
  }>
> {
  const { authId, authToken } = getPlivoEnv();
  if (!authId || !authToken) return [];

  const auth = Buffer.from(`${authId}:${authToken}`).toString('base64');
  const all: Array<{
    callUuid: string;
    parentCallUuid: string;
    fromNumber: string;
    toNumber: string;
    callDirection: 'inbound' | 'outbound';
    callState: string;
    hangupCause: string;
    callDuration: number;
    billDuration: number;
    initiationTime: string;
    answerTime: string;
    endTime: string;
  }> = [];

  const limit = 20;
  for (let page = 0; page < maxPages; page++) {
    const offset = page * limit;
    const res = await fetch(
      `https://api.plivo.com/v1/Account/${authId}/Call/?limit=${limit}&offset=${offset}`,
      { headers: { Authorization: `Basic ${auth}` }, cache: 'no-store' }
    );
    if (!res.ok) break;
    const data = await res.json().catch(() => ({}));
    const objects: any[] = Array.isArray(data?.objects) ? data.objects : [];
    if (objects.length === 0) break;

    for (const c of objects) {
      if (!c?.call_uuid) continue;
      all.push({
        callUuid: c.call_uuid,
        parentCallUuid: c.parent_call_uuid || '',
        fromNumber: c.from_number || '',
        toNumber: c.to_number || '',
        callDirection: c.call_direction === 'inbound' ? 'inbound' : 'outbound',
        callState: c.call_state || '',
        hangupCause: c.hangup_cause_name || c.hangup_cause || '',
        callDuration: Number(c.call_duration || 0),
        billDuration: Number(c.bill_duration || 0),
        initiationTime: c.initiation_time || '',
        answerTime: c.answer_time || '',
        endTime: c.end_time || '',
      });
    }

    if (objects.length < limit) break;
  }

  return all;
}

export async function configurePlivoApplicationWebhooks(baseUrl: string) {
  const { authId, authToken, applicationId } = getPlivoEnv();
  if (!authId || !authToken || !applicationId) {
    throw new Error('Missing PLIVO_AUTH_ID, PLIVO_AUTH_TOKEN, or PLIVO_APPLICATION_ID');
  }
  const client: any = new plivo.Client(authId, authToken);
  const answerUrl = `${baseUrl}/api/plivo/webhooks/answer`;
  const hangupUrl = `${baseUrl}/api/plivo/webhooks/hangup`;
  const updated = await client.applications.update(applicationId, {
    answerUrl,
    answerMethod: 'POST',
    hangupUrl,
    hangupMethod: 'POST',
  });
  return {
    updated: true,
    answerUrl,
    hangupUrl,
    message: updated?.message || 'Application updated',
  };
}

export async function initiateServerPlivoCall(opts: {
  to: string;
  callerId?: string;
  baseUrl: string;
  agentName: string;
  employeeId: string;
  leadId?: string;
  customerId?: string;
  recordConsent?: boolean;
}) {
  const { authId, authToken, phoneNumber } = getPlivoEnv();
  if (!authId || !authToken) {
    throw new Error('Plivo credentials are not configured on the server.');
  }
  const effectiveCallerId = opts.callerId || phoneNumber;
  const client: any = new plivo.Client(authId, authToken);
  const answerUrl = new URL(`${opts.baseUrl}/api/plivo/webhooks/answer`);
  answerUrl.searchParams.set('X-PH-Agent', opts.agentName);
  answerUrl.searchParams.set('X-PH-EmployeeId', opts.employeeId);
  if (opts.leadId) answerUrl.searchParams.set('X-PH-LeadId', opts.leadId);
  if (opts.customerId) answerUrl.searchParams.set('X-PH-CustomerId', opts.customerId);
  answerUrl.searchParams.set('X-PH-Record', opts.recordConsent ? 'true' : 'false');

  const rawDigits = opts.to.trim();
  const normalizedTo = rawDigits.startsWith('+')
    ? '+' + rawDigits.slice(1).replace(/\D/g, '')
    : (() => {
        const d = rawDigits.replace(/\D/g, '');
        if (d.length === 10) return `+91${d}`;
        if (d.length === 11 && d.startsWith('0')) return `+91${d.slice(1)}`;
        if (d.length === 12 && d.startsWith('91')) return `+${d}`;
        return `+${d}`;
      })();

  const res = await client.calls.create(
    effectiveCallerId,
    normalizedTo,
    answerUrl.toString(),
    {
      answerMethod: 'POST',
      hangupUrl: `${opts.baseUrl}/api/plivo/webhooks/hangup`,
      hangupMethod: 'POST',
      callbackUrl: `${opts.baseUrl}/api/plivo/webhooks/status`,
      callbackMethod: 'POST',
    }
  );
  return {
    requestUuid: res?.requestUuid || res?.request_uuid || '',
    message: res?.message || 'Call initiated',
    callerId: effectiveCallerId,
  };
}
