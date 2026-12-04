import fs from 'fs';
import os from 'os';
import path from 'path';
import { prisma } from '../src/lib/prisma';
import { ensurePostgresSeeded } from '../src/db/prismaRepo';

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

async function getCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const { collection, model } of COLLECTION_MODEL_MAP) {
    const delegate = (prisma as any)[model];
    counts[collection] = await delegate.count();
  }
  return counts;
}

async function main() {
  if (!process.env.DATABASE_URL) {
    throw new Error('DATABASE_URL is required to run prisma/seed.ts');
  }

  console.log('--- AetherX PostgreSQL Seed & Backfill ---');
  const before = await getCounts();
  console.log('Before counts:', JSON.stringify(before));

  // 1. Ensure baseline seed data (5 users, org, settings, etc.)
  await ensurePostgresSeeded();

  // 2. Backfill any additional records from local JSON file if present
  const jsonPath = path.join(os.tmpdir(), '.data', 'aetherx_db.json');
  if (fs.existsSync(jsonPath)) {
    console.log(`Found local JSON snapshot at ${jsonPath}; backfilling missing records...`);
    const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
    for (const { collection, model } of COLLECTION_MODEL_MAP) {
      const rows = Array.isArray(raw[collection]) ? raw[collection] : [];
      if (rows.length === 0) continue;
      const delegate = (prisma as any)[model];
      try {
        await delegate.createMany({ data: rows, skipDuplicates: true });
      } catch (err: any) {
        console.warn(`Warning backfilling ${collection}:`, err?.message || err);
      }
    }
  } else {
    console.log(`No local JSON file at ${jsonPath}; seeded default dataset.`);
  }

  const after = await getCounts();
  console.log('After counts:', JSON.stringify(after));
  console.log('--- Seed & Backfill Complete ---');
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
