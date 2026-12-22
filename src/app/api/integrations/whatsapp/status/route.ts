import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  getWhatsAppEnvStatus,
  getWhatsAppIntegrationRecord,
  normalizeWhatsAppPhone,
  saveWhatsAppIntegrationRecord,
  WHATSAPP_OFFICIAL_NUMBER,
} from '@/lib/whatsapp';

export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const env = getWhatsAppEnvStatus();
  const rec = await getWhatsAppIntegrationRecord();
  const cfg = rec?.config || {};

  const templates = Array.isArray(cfg.templates) && cfg.templates.length > 0
    ? cfg.templates
    : DEFAULT_WHATSAPP_TEMPLATES;
  const messages = Array.isArray(cfg.messages) ? cfg.messages : [];
  const optedOutPhones = Array.isArray(cfg.optedOutPhones) ? cfg.optedOutPhones : [];

  return NextResponse.json({
    officialNumber: WHATSAPP_OFFICIAL_NUMBER,
    configured: env.configured,
    coexistenceSupported: true,
    missingEnv: env.missing,
    hasWabaId: Boolean(env.wabaId || env.companies?.BrainNeti?.wabaId || env.companies?.StartAppGuru?.wabaId),
    hasVerifyToken: Boolean(env.verifyToken),
    statusLabel: env.configured ? 'Connected' : 'Credentials Pending',
    companies: {
      BrainNeti: {
        officialNumber: env.companies.BrainNeti.officialNumber,
        configured: env.companies.BrainNeti.configured,
        hasWabaId: Boolean(env.companies.BrainNeti.wabaId),
        missingEnv: env.companies.BrainNeti.missing,
      },
      StartAppGuru: {
        officialNumber: env.companies.StartAppGuru.officialNumber,
        configured: env.companies.StartAppGuru.configured,
        hasWabaId: Boolean(env.companies.StartAppGuru.wabaId),
        missingEnv: env.companies.StartAppGuru.missing,
      },
    },
    templates,
    messages,
    optedOutPhones,
    lastSync: rec?.lastSync || null,
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await request.json().catch(() => ({}));
  const rec = await getWhatsAppIntegrationRecord();
  const cfg = rec?.config || {};
  const existingTemplates = Array.isArray(cfg.templates) && cfg.templates.length > 0
    ? cfg.templates
    : [...DEFAULT_WHATSAPP_TEMPLATES];
  const optedOutPhones: string[] = Array.isArray(cfg.optedOutPhones) ? [...cfg.optedOutPhones] : [];

  if (body?.action === 'save_template') {
    const name = String(body.name || '').trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
    const tplBody = String(body.body || '').trim();
    if (!name || !tplBody) {
      return NextResponse.json({ error: 'Template name and body are required.' }, { status: 400 });
    }
    const nextTpl = {
      id: body.id || `tpl-${Date.now()}`,
      name,
      category: body.category || 'UTILITY',
      language: body.language || 'en',
      body: tplBody,
      status: body.status === 'Approved' ? 'Approved' : 'Draft',
    };
    const idx = existingTemplates.findIndex((t: any) => t.id === nextTpl.id || t.name === nextTpl.name);
    if (idx >= 0) existingTemplates[idx] = nextTpl;
    else existingTemplates.push(nextTpl);

    await saveWhatsAppIntegrationRecord({ config: { templates: existingTemplates } });
    return NextResponse.json({ success: true, templates: existingTemplates });
  }

  if (body?.action === 'delete_template') {
    const next = existingTemplates.filter((t: any) => t.id !== body.id);
    await saveWhatsAppIntegrationRecord({ config: { templates: next } });
    return NextResponse.json({ success: true, templates: next });
  }

  if (body?.action === 'toggle_opt_out') {
    const phoneDigits = normalizeWhatsAppPhone(body.phone || '');
    if (!phoneDigits) {
      return NextResponse.json({ error: 'Valid phone required' }, { status: 400 });
    }
    const optedOut = Boolean(body.optedOut);
    const nextOptOut = optedOut
      ? Array.from(new Set([...optedOutPhones, phoneDigits]))
      : optedOutPhones.filter((p) => p !== phoneDigits);
    await saveWhatsAppIntegrationRecord({ config: { optedOutPhones: nextOptOut } });
    return NextResponse.json({ success: true, optedOutPhones: nextOptOut });
  }

  return NextResponse.json({ error: 'Unsupported action' }, { status: 400 });
}
