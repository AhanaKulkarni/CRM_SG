import { NextResponse } from 'next/server';
import {
  getWhatsAppEnvStatus,
  getWhatsAppIntegrationRecord,
  normalizeWhatsAppPhone,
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
  const rec = await getWhatsAppIntegrationRecord();
  const cfg = rec?.config || {};
  const messages: WhatsAppMessageRecord[] = Array.isArray(cfg.messages) ? [...cfg.messages] : [];
  const optedOutPhones: string[] = Array.isArray(cfg.optedOutPhones) ? [...cfg.optedOutPhones] : [];
  let changed = false;

  for (const entry of payload?.entry || []) {
    for (const ch of entry?.changes || []) {
      const value = ch?.value || {};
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
      // Handle incoming customer opt-out replies ("STOP" / "UNSUBSCRIBE")
      for (const msg of value?.messages || []) {
        const txt = String(msg?.text?.body || '').trim().toUpperCase();
        if (['STOP', 'UNSUBSCRIBE', 'OPT OUT', 'OPTOUT'].includes(txt)) {
          const fromDigits = normalizeWhatsAppPhone(msg.from || '');
          if (fromDigits && !optedOutPhones.includes(fromDigits)) {
            optedOutPhones.push(fromDigits);
            changed = true;
          }
        }
      }
    }
  }

  if (changed) {
    await saveWhatsAppIntegrationRecord({
      connected: true,
      config: { messages, optedOutPhones },
    });
  }

  return NextResponse.json({ received: true, updated: changed });
}
