import { NextResponse } from 'next/server';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getSessionUser } from '@/lib/auth';
import { prisma, isPostgresConfigured } from '@/lib/prisma';
import { ensurePostgresSeeded } from '@/db/prismaRepo';

const COLLECTION_MODEL_MAP: Array<{ collection: string; model: keyof typeof prisma }> = [
  { collection: 'organisations', model: 'organisation' },
  { collection: 'authorisedUsers', model: 'authorisedUser' },
  { collection: 'sessions', model: 'session' },
  { collection: 'organisationSettings', model: 'organisationSettings' },
  { collection: 'employees', model: 'employee' },
  { collection: 'leads', model: 'lead' },
  { collection: 'customers', model: 'customer' },
  { collection: 'tasks', model: 'task' },
  { collection: 'todos', model: 'todo' },
  { collection: 'calendarEvents', model: 'calendarEvent' },
  { collection: 'reminders', model: 'reminder' },
  { collection: 'notifications', model: 'notification' },
  { collection: 'campaigns', model: 'marketingCampaign' },
  { collection: 'callLogs', model: 'callLog' },
  { collection: 'notes', model: 'note' },
  { collection: 'invoices', model: 'invoice' },
  { collection: 'chatChannels', model: 'chatChannel' },
  { collection: 'chatMessages', model: 'chatMessage' },
  { collection: 'tickets', model: 'supportTicket' },
  { collection: 'workflows', model: 'automationWorkflow' },
  { collection: 'workflowRuns', model: 'workflowRun' },
  { collection: 'integrations', model: 'integration' },
  { collection: 'activityLogs', model: 'activityLog' },
  { collection: 'enquiries', model: 'enquiry' },
  { collection: 'subscriptions', model: 'subscription' },
  { collection: 'billingHistory', model: 'billingHistory' },
  { collection: 'formFields', model: 'formField' },
];

async function getPgCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const { collection, model } of COLLECTION_MODEL_MAP) {
    counts[collection] = await (prisma as any)[model].count();
  }
  return counts;
}

export async function GET() {
  const user = await getSessionUser();
  if (!user || (user.role !== 'Developer' && user.role !== 'Admin')) {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }
  if (!isPostgresConfigured()) {
    return NextResponse.json({ configured: false, error: 'DATABASE_URL is not configured.' }, { status: 503 });
  }
  const counts = await getPgCounts();
  return NextResponse.json({ configured: true, backend: 'postgres', counts });
}

export async function POST() {
  const user = await getSessionUser();
  if (!user || (user.role !== 'Developer' && user.role !== 'Admin')) {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }
  if (!isPostgresConfigured()) {
    return NextResponse.json({ error: 'DATABASE_URL is not configured.' }, { status: 503 });
  }

  const before = await getPgCounts();
  await ensurePostgresSeeded();

  let backfilledFromJson = false;
  const jsonPath = path.join(os.tmpdir(), '.data', 'aetherx_db.json');
  if (fs.existsSync(jsonPath)) {
    const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
    for (const { collection, model } of COLLECTION_MODEL_MAP) {
      const rows = Array.isArray(raw[collection]) ? raw[collection] : [];
      if (rows.length === 0) continue;
      await (prisma as any)[model].createMany({ data: rows, skipDuplicates: true });
    }
    backfilledFromJson = true;
  }

  const after = await getPgCounts();
  return NextResponse.json({
    success: true,
    backend: 'postgres',
    backfilledFromJson,
    before,
    after,
  });
}
