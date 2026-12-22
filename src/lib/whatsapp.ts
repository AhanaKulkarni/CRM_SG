import { dbRepo } from '@/db/repo';

export const WHATSAPP_OFFICIAL_NUMBER = '+91 93262 44864';

export type WhatsAppCompanyKey = 'BrainNeti' | 'StartAppGuru';

export interface WhatsAppCompanyEnvStatus {
  company: WhatsAppCompanyKey;
  officialNumber: string;
  configured: boolean;
  accessToken: string;
  phoneNumberId: string;
  wabaId: string;
  missing: string[];
}

export interface WhatsAppTemplate {
  id: string;
  name: string;
  category: 'UTILITY' | 'MARKETING' | 'AUTHENTICATION';
  language: string;
  body: string;
  status: 'Draft' | 'Approved';
  company?: WhatsAppCompanyKey | 'ALL';
}

export interface WhatsAppMessageRecord {
  id: string;
  wamid?: string;
  company?: WhatsAppCompanyKey;
  phoneNumberId?: string;
  wabaId?: string;
  direction?: 'outbound' | 'inbound' | 'app_echo';
  leadId?: string;
  leadName?: string;
  phone: string;
  templateName?: string;
  body: string;
  status: 'sent' | 'delivered' | 'read' | 'failed' | 'received';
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
    company: 'StartAppGuru',
  },
  {
    id: 'tpl-followup-2',
    name: 'missed_call_followup',
    category: 'UTILITY',
    language: 'en',
    body: 'Hi {{1}}, we tried reaching you from StartAppGuru. Let us know a convenient time to connect.',
    status: 'Draft',
    company: 'StartAppGuru',
  },
  {
    id: 'tpl-brainneti-1',
    name: 'brainneti_followup',
    category: 'UTILITY',
    language: 'en',
    body: 'Hello {{1}}, thank you for connecting with BrainNeti. Let us know a convenient time for your session.',
    status: 'Draft',
    company: 'BrainNeti',
  },
];

export function getCompanyWhatsAppEnv(company: WhatsAppCompanyKey): WhatsAppCompanyEnvStatus {
  if (company === 'BrainNeti') {
    const accessToken = process.env.WHATSAPP_BRAINNETI_ACCESS_TOKEN || '';
    const phoneNumberId = process.env.WHATSAPP_BRAINNETI_PHONE_NUMBER_ID || '';
    const wabaId = process.env.WHATSAPP_BRAINNETI_WABA_ID || '';
    const officialNumber = process.env.WHATSAPP_BRAINNETI_NUMBER || 'BrainNeti WhatsApp Business (Pending)';
    const missing: string[] = [];
    if (!accessToken) missing.push('WHATSAPP_BRAINNETI_ACCESS_TOKEN');
    if (!phoneNumberId) missing.push('WHATSAPP_BRAINNETI_PHONE_NUMBER_ID');
    if (!wabaId) missing.push('WHATSAPP_BRAINNETI_WABA_ID');
    return {
      company: 'BrainNeti',
      officialNumber,
      configured: Boolean(accessToken && phoneNumberId),
      accessToken,
      phoneNumberId,
      wabaId,
      missing,
    };
  }

  const accessToken =
    process.env.WHATSAPP_STARTAPPGURU_ACCESS_TOKEN || process.env.WHATSAPP_ACCESS_TOKEN || '';
  const phoneNumberId =
    process.env.WHATSAPP_STARTAPPGURU_PHONE_NUMBER_ID || process.env.WHATSAPP_PHONE_NUMBER_ID || '';
  const wabaId = process.env.WHATSAPP_STARTAPPGURU_WABA_ID || process.env.WHATSAPP_WABA_ID || '';
  const officialNumber = process.env.WHATSAPP_STARTAPPGURU_NUMBER || WHATSAPP_OFFICIAL_NUMBER;
  const missing: string[] = [];
  if (!accessToken) missing.push('WHATSAPP_STARTAPPGURU_ACCESS_TOKEN');
  if (!phoneNumberId) missing.push('WHATSAPP_STARTAPPGURU_PHONE_NUMBER_ID');
  if (!wabaId) missing.push('WHATSAPP_STARTAPPGURU_WABA_ID');
  return {
    company: 'StartAppGuru',
    officialNumber,
    configured: Boolean(accessToken && phoneNumberId),
    accessToken,
    phoneNumberId,
    wabaId,
    missing,
  };
}

export function resolveWhatsAppCompanyByWebhookMeta(
  phoneNumberId?: string,
  wabaId?: string,
  displayPhone?: string
): WhatsAppCompanyKey | '' {
  const bn = getCompanyWhatsAppEnv('BrainNeti');
  const sg = getCompanyWhatsAppEnv('StartAppGuru');
  if (phoneNumberId) {
    if (bn.phoneNumberId && bn.phoneNumberId === phoneNumberId) return 'BrainNeti';
    if (sg.phoneNumberId && sg.phoneNumberId === phoneNumberId) return 'StartAppGuru';
  }
  if (wabaId) {
    if (bn.wabaId && bn.wabaId === wabaId) return 'BrainNeti';
    if (sg.wabaId && sg.wabaId === wabaId) return 'StartAppGuru';
  }
  if (displayPhone) {
    const disp10 = normalizeWhatsAppPhone(displayPhone).slice(-10);
    if (bn.officialNumber && normalizeWhatsAppPhone(bn.officialNumber).slice(-10) === disp10) return 'BrainNeti';
    if (sg.officialNumber && normalizeWhatsAppPhone(sg.officialNumber).slice(-10) === disp10) return 'StartAppGuru';
  }
  return '';
}

export function getWhatsAppEnvStatus() {
  const accessToken = process.env.WHATSAPP_ACCESS_TOKEN || process.env.WHATSAPP_STARTAPPGURU_ACCESS_TOKEN || '';
  const phoneNumberId =
    process.env.WHATSAPP_PHONE_NUMBER_ID || process.env.WHATSAPP_STARTAPPGURU_PHONE_NUMBER_ID || '';
  const wabaId = process.env.WHATSAPP_WABA_ID || process.env.WHATSAPP_STARTAPPGURU_WABA_ID || '';
  const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || '';
  const brainNeti = getCompanyWhatsAppEnv('BrainNeti');
  const startAppGuru = getCompanyWhatsAppEnv('StartAppGuru');
  const missing: string[] = [];
  if (!accessToken && !brainNeti.accessToken) missing.push('WHATSAPP_ACCESS_TOKEN');
  if (!phoneNumberId && !brainNeti.phoneNumberId) missing.push('WHATSAPP_PHONE_NUMBER_ID');
  return {
    configured: brainNeti.configured || startAppGuru.configured,
    accessToken,
    phoneNumberId,
    wabaId,
    verifyToken,
    missing,
    companies: {
      BrainNeti: brainNeti,
      StartAppGuru: startAppGuru,
    },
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
