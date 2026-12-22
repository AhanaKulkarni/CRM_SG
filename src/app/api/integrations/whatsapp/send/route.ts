import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { isRecordAllowedForCallerCompany, resolveUserOperationalCompany } from '@/lib/rbac';
import {
  getCompanyWhatsAppEnv,
  getWhatsAppIntegrationRecord,
  normalizeWhatsAppPhone,
  saveWhatsAppIntegrationRecord,
  WhatsAppCompanyKey,
  WhatsAppMessageRecord,
} from '@/lib/whatsapp';

export async function POST(request: Request) {
  // Never send automated WhatsApp messages without an authorised logged-in employee
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const { leadId, phone, company: requestedCompany, templateName, language = 'en', variables = [], customText = '' } = body || {};

  const [leads, employees, authorisedUsers] = await Promise.all([
    dbRepo.get('leads'),
    dbRepo.get('employees'),
    dbRepo.get('authorisedUsers'),
  ]);
  const lead = leadId ? (leads || []).find((l: any) => l.id === leadId) : null;
  const rawCompany = String(requestedCompany || lead?.operationalCompany || lead?.company || '').toLowerCase();
  const targetCompany: WhatsAppCompanyKey = rawCompany.includes('brainneti') ? 'BrainNeti' : 'StartAppGuru';

  if (user.role === 'Caller') {
    const callerCompany = resolveUserOperationalCompany(user, [...(authorisedUsers || []), ...(employees || [])]);
    if (!isRecordAllowedForCallerCompany(targetCompany, callerCompany)) {
      return NextResponse.json(
        { error: `Forbidden: Caller belongs to ${callerCompany} and cannot send ${targetCompany} WhatsApp messages.` },
        { status: 403 }
      );
    }
  }

  const rawPhone = phone || lead?.phone || '';
  const toPhone = normalizeWhatsAppPhone(rawPhone);
  if (!toPhone || toPhone.length < 10) {
    return NextResponse.json({ error: 'Valid recipient phone number is required.' }, { status: 400 });
  }

  const rec = await getWhatsAppIntegrationRecord();
  const cfg = rec?.config || {};
  const optedOutPhones: string[] = Array.isArray(cfg.optedOutPhones) ? cfg.optedOutPhones : [];
  if (lead?.dnc || lead?.status === 'Do Not Call' || optedOutPhones.includes(toPhone)) {
    return NextResponse.json(
      { error: 'Recipient has opted out / marked Do Not Call. WhatsApp message blocked.' },
      { status: 403 }
    );
  }

  const env = getCompanyWhatsAppEnv(targetCompany);
  if (!env.configured) {
    return NextResponse.json(
      {
        error: `Meta WhatsApp Cloud API credentials missing for ${targetCompany}: ${env.missing.join(', ')}`,
        company: targetCompany,
        missingEnv: env.missing,
      },
      { status: 400 }
    );
  }

  const payload = templateName
    ? {
        messaging_product: 'whatsapp',
        to: toPhone,
        type: 'template',
        template: {
          name: templateName,
          language: { code: language },
          ...(Array.isArray(variables) && variables.length > 0
            ? {
                components: [
                  {
                    type: 'body',
                    parameters: variables.map((v: string) => ({ type: 'text', text: String(v) })),
                  },
                ],
              }
            : {}),
        },
      }
    : {
        messaging_product: 'whatsapp',
        to: toPhone,
        type: 'text',
        text: { body: customText },
      };

  const graphRes = await fetch(`https://graph.facebook.com/v20.0/${env.phoneNumberId}/messages`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const graphJson = await graphRes.json().catch(() => ({}));
  const nowIso = new Date().toISOString();
  const existingMessages: WhatsAppMessageRecord[] = Array.isArray(cfg.messages) ? [...cfg.messages] : [];

  const msgRecord: WhatsAppMessageRecord = {
    id: `wa-${Date.now()}`,
    wamid: graphJson?.messages?.[0]?.id || '',
    company: targetCompany,
    phoneNumberId: env.phoneNumberId,
    wabaId: env.wabaId || undefined,
    direction: 'outbound',
    leadId: lead?.id || leadId || '',
    leadName: lead?.name || '',
    phone: toPhone,
    templateName: templateName || undefined,
    body: customText || `Template: ${templateName}`,
    status: graphRes.ok ? 'sent' : 'failed',
    error: graphRes.ok ? undefined : graphJson?.error?.message || `Meta API HTTP ${graphRes.status}`,
    sentBy: user.name,
    sentAt: nowIso,
    updatedAt: nowIso,
  };

  existingMessages.unshift(msgRecord);
  await saveWhatsAppIntegrationRecord({
    connected: graphRes.ok || Boolean(rec?.connected),
    config: { messages: existingMessages.slice(0, 500) },
  });

  await dbRepo.insert('activityLogs', {
    who: user.name,
    what: graphRes.ok ? 'sent WhatsApp follow-up to' : 'WhatsApp send failed for',
    target: lead?.name || toPhone,
    type: 'whatsapp',
    time: nowIso,
  });

  if (!graphRes.ok) {
    return NextResponse.json(
      { error: msgRecord.error, message: msgRecord },
      { status: graphRes.status >= 400 ? graphRes.status : 400 }
    );
  }

  return NextResponse.json({ success: true, message: msgRecord });
}
