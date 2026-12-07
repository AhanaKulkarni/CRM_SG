import { dbRepo } from '@/db/repo';

export const WHATSAPP_OFFICIAL_NUMBER = '+91 93262 44864';

export interface WhatsAppTemplate {
  id: string;
  name: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  language: string;
  body: string;
  status: 'Draft' | 'Approved';
}

export interface WhatsAppMessageRecord {
  id: string;
  wamid?: string;
  leadId?: string;
  leadName?: string;
  phone: string;
  templateName?: string;
  body: string;
  status: 'sent' | 'delivered' | 'read' | 'failed';
  error?: string;
  sentBy: string;
  sentAt: string;
  updatedAt?: string;
}

export const DEFAULT_WHATSAPP_TEMPLATES: WhatsAppTemplate[] = [
  {
    id: 'tpl-followup-1',
    name: 'counselling_followup',
    category: 'UTILITY',
    language: 'en',
    body: 'Hello {{1}}, thank you for speaking with StartAppGuru. Reply to schedule your counselling session.',
    status: 'Draft',
  },
  {
    id: 'tpl-followup-2',
    name: 'missed_call_followup',
    category: 'UTILITY',
    language: 'en',
    body: 'Hi {{1}}, we tried reaching you from StartAppGuru. Let us know a convenient time to connect.',
    status: 'Draft',
  },
];

export function getWhatsAppEnvStatus() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || '';
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const wabaId = process.env.WHATSAPP_WABA_ID || '';
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || '';
  const missing: string[] = [];
  if (!accessToken) missing.push('WHATSAPP_ACCESS_TOKEN');
  if (!phoneNumberId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
  return {
    configured: missing.length === 0,
    accessToken,
    phoneNumberId,
    wabaId,
    verifyToken,
    missing,
  };
}

export function normalizeWhatsAppPhone(raw = ''): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits;
}

export async function getWhatsAppIntegrationRecord() {
  const list = (await dbRepo.get('integrations')) || [];
  return list.find((i: any) => i.id === 'int-whatsapp' || i.name === 'WhatsApp') || null;
}

export async function saveWhatsAppIntegrationRecord(patch: {
  connected?: boolean;
  config: Record<string, any>;
}) {
  const existing = await getWhatsAppIntegrationRecord();
  if (existing) {
    return await dbRepo.update('integrations', existing.id, {
      name: 'WhatsApp',
      connected: patch.connected !== undefined ? patch.connected : existing.connected,
      config: { ...(existing.config || {}), ...patch.config },
      lastSync: new Date().toISOString(),
    });
  }
  return await dbRepo.insert('integrations', {
    id: 'int-whatsapp',
    name: 'WhatsApp',
    connected: Boolean(patch.connected),
    config: patch.config,
    lastSync: new Date().toISOString(),
  });
}
