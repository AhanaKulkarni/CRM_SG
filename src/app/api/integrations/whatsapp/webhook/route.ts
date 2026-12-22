import { NextResponse } from 'next/server';
import { dbRepo } from '@/db/repo';
import {
  getWhatsAppEnvStatus,
  getWhatsAppIntegrationRecord,
  normalizeWhatsAppPhone,
  resolveWhatsAppCompanyByWebhookMeta,
  saveWhatsAppIntegrationRecord,
  WhatsAppMessageRecord,
} from '@/lib/whatsapp';

export async function GET(req: Request) {
  const url = new URL(req.url);
  const mode = url.searchParams.get('hub.mode');
  const token = url.searchParams.get('hub.verify_token');
  const challenge = url.searchParams.get('hub.challenge');
  const env = getWhatsAppEnvStatus();

  if (mode === 'subscribe' && env.verifyToken && token === env.verifyToken && challenge) {
    return new NextResponse(challenge, { status: 200 });
  }
  return NextResponse.json({ error: 'Verification failed' }, { status: 403 });
}

export async function POST(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const [rec, leads] = await Promise.all([
    getWhatsAppIntegrationRecord(),
    dbRepo.get('leads'),
  ]);
  const cfg = rec?.config || {};
  const messages: WhatsAppMessageRecord[] = Array.isArray(cfg.messages) ? [...cfg.messages] : [];
  const optedOutPhones: string[] = Array.isArray(cfg.optedOutPhones) ? [...cfg.optedOutPhones] : [];
  let changed = false;

  const findMatchingLead = (phoneDigits: string, company: string) => {
    const p10 = phoneDigits.slice(-10);
    if (!p10) return null;
    return (leads || []).find((l: any) => {
      if (l.deletedAt) return false;
      const lp10 = normalizeWhatsAppPhone(l.phone || '').slice(-10);
      if (lp10 !== p10) return false;
      if (company) {
        const lComp = String(l.operationalCompany || l.company || '').toLowerCase();
        if (company === 'BrainNeti') return lComp.includes('brainneti');
        if (company === 'StartAppGuru') return !lComp.includes('brainneti');
      }
      return true;
    }) || null;
  };

  for (const entry of payload?.entry || []) {
    const wabaId = String(entry?.id || '');
    for (const ch of entry?.changes || []) {
      const value = ch?.value || {};
      const phoneNumberId = String(value?.metadata?.phone_number_id || '');
      const displayPhone = String(value?.metadata?.display_phone_number || '');
      const company = resolveWhatsAppCompanyByWebhookMeta(phoneNumberId, wabaId, displayPhone);

      // Update delivery statuses (sent -> delivered -> read -> failed)
      for (const st of value?.statuses || []) {
        const wamid = st.id;
        const nextStatus = String(st.status || '').toLowerCase();
        if (!wamid || !['sent', 'delivered', 'read', 'failed'].includes(nextStatus)) continue;
        const idx = messages.findIndex((m) => m.wamid === wamid);
        if (idx >= 0) {
          messages[idx] = {
            ...messages[idx],
            status: nextStatus as WhatsAppMessageRecord['status'],
            error: st.errors?.[0]?.message || messages[idx].error,
            updatedAt: new Date().toISOString(),
          };
          changed = true;
        }
      }

      // Persist incoming customer messages & handle opt-out replies
      for (const msg of value?.messages || []) {
        const fromDigits = normalizeWhatsAppPhone(msg.from || '');
        const txt = String(msg?.text?.body || msg?.button?.text || `[${msg?.type || 'message'}]`).trim();
        const matchedLead = findMatchingLead(fromDigits, company);
        const wamid = String(msg.id || '');
        if (!wamid || !messages.some((m) => m.wamid === wamid)) {
          messages.unshift({
            id: `wa-in-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            wamid,
            company: company || undefined,
            phoneNumberId: phoneNumberId || undefined,
            wabaId: wabaId || undefined,
            direction: 'inbound',
            leadId: matchedLead?.id || '',
            leadName: matchedLead?.name || '',
            phone: fromDigits,
            body: txt,
            status: 'received',
            sentBy: matchedLead?.name || fromDigits,
            sentAt: msg.timestamp ? new Date(Number(msg.timestamp) * 1000).toISOString() : new Date().toISOString(),
          });
          changed = true;
        }
        const upper = txt.toUpperCase();
        if (['STOP', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT'].includes(upper)) {
          if (fromDigits && !optedOutPhones.includes(fromDigits)) {
            optedOutPhones.push(fromDigits);
            changed = true;
          }
        }
      }

      // WhatsApp Business App Coexistence echoes (messages sent from the mobile WhatsApp Business App)
      for (const echo of value?.message_echoes || []) {
        const toDigits = normalizeWhatsAppPhone(echo.to || '');
        const txt = String(echo?.text?.body || `[${echo?.type || 'app_echo'}]`).trim();
        const matchedLead = findMatchingLead(toDigits, company);
        const wamid = String(echo.id || '');
        if (!wamid || !messages.some((m) => m.wamid === wamid)) {
          messages.unshift({
            id: `wa-echo-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            wamid,
            company: company || undefined,
            phoneNumberId: phoneNumberId || undefined,
            wabaId: wabaId || undefined,
            direction: 'app_echo',
            leadId: matchedLead?.id || '',
            leadName: matchedLead?.name || '',
            phone: toDigits,
            body: txt,
            status: 'sent',
            sentBy: 'WhatsApp Business App',
            sentAt: echo.timestamp ? new Date(Number(echo.timestamp) * 1000).toISOString() : new Date().toISOString(),
          });
          changed = true;
        }
      }
    }
  }

  if (changed) {
    await saveWhatsAppIntegrationRecord({
      connected: true,
      config: { messages: messages.slice(0, 500), optedOutPhones },
    });
  }

  return NextResponse.json({ received: true, updated: changed });
}
