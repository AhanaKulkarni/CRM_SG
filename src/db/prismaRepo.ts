import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { getInitialDbState } from './index';

const COLLECTION_MODEL_MAP: Record<string, keyof typeof prisma> = {
  organisations: 'organisation',
  authorisedUsers: 'authorisedUser',
  sessions: 'session',
  organisationSettings: 'organisationSettings',
  employees: 'employee',
  leads: 'lead',
  customers: 'customer',
  tasks: 'task',
  todos: 'todo',
  calendarEvents: 'calendarEvent',
  reminders: 'reminder',
  notifications: 'notification',
  marketingCampaigns: 'marketingCampaign',
  callLogs: 'callLog',
  notes: 'note',
  invoices: 'invoice',
  chatChannels: 'chatChannel',
  chatMessages: 'chatMessage',
  supportTickets: 'supportTicket',
  automationWorkflows: 'automationWorkflow',
  workflowRuns: 'workflowRun',
  integrations: 'integration',
  activityLogs: 'activityLog',
  enquiries: 'enquiry',
  subscriptions: 'subscription',
  billingHistory: 'billingHistory',
  formFields: 'formField',
};

function getDelegate(collection: string): any {
  const key = COLLECTION_MODEL_MAP[collection];
  if (!key) throw new Error(`Unknown collection: ${collection}`);
  return (prisma as any)[key];
}

function sanitizeRecord(collection: string, item: any) {
  const id = item.id || crypto.randomUUID();
  const base = { ...item, id };
  delete base.createdAt;
  delete base.updatedAt;
  if (collection === 'leads') {
    base.value = Number(base.value) || 50000;
    base.dnc = Boolean(base.dnc);
    base.assignmentHistory = Array.isArray(base.assignmentHistory) ? base.assignmentHistory : [];
    base.created = base.created || new Date().toISOString().slice(0, 10);
  }
  if (collection === 'callLogs') {
    base.duration = Number(base.duration) || 0;
    base.recordingDuration = Number(base.recordingDuration) || 0;
    base.date = base.date || new Date().toISOString().slice(0, 10);
  }
  if (collection === 'campaigns') {
    base.assignedCallers = Array.isArray(base.assignedCallers) ? base.assignedCallers : [];
    base.budget = Number(base.budget) || 0;
    base.spend = Number(base.spend) || 0;
    base.leads = Number(base.leads) || 0;
    base.conversions = Number(base.conversions) || 0;
    base.revenue = Number(base.revenue) || 0;
  }
  if (collection === 'reminders') {
    base.done = Boolean(base.done);
    base.auto = Boolean(base.auto);
    base.acknowledged = Boolean(base.acknowledged);
  }
  if (collection === 'notes') {
    base.pinned = Boolean(base.pinned);
    base.editHistory = Array.isArray(base.editHistory) ? base.editHistory : [];
  }
  return base;
}

let seedPromise: Promise<void> | null = null;

export async function ensurePostgresSeeded() {
  if (seedPromise) return seedPromise;
  seedPromise = (async () => {
    try {
      const [existingUsers, existingLeadCount] = await Promise.all([
        prisma.authorisedUser.count(),
        prisma.lead.count(),
      ]);
      const initial = getInitialDbState();

      if (existingUsers === 0) {
        await Promise.all([
          prisma.organisation.createMany({
            data: initial.organisations.map((o: any) => sanitizeRecord('organisations', o)),
            skipDuplicates: true,
          }),
          prisma.authorisedUser.createMany({
            data: initial.authorisedUsers.map((u: any) => sanitizeRecord('authorisedUsers', u)),
            skipDuplicates: true,
          }),
          prisma.employee.createMany({
            data: initial.employees.map((e: any) => sanitizeRecord('employees', e)),
            skipDuplicates: true,
          }),
          prisma.chatChannel.createMany({
            data: initial.chatChannels.map((c: any) => sanitizeRecord('chatChannels', c)),
            skipDuplicates: true,
          }),
          prisma.integration.createMany({
            data: initial.integrations.map((i: any) => sanitizeRecord('integrations', i)),
            skipDuplicates: true,
          }),
          prisma.activityLog.createMany({
            data: initial.activityLogs.map((a: any) => sanitizeRecord('activityLogs', a)),
            skipDuplicates: true,
          }),
          prisma.formField.createMany({
            data: initial.formFields.map((f: any) => sanitizeRecord('formFields', f)),
            skipDuplicates: true,
          }),
        ]);
      }

      if (existingLeadCount === 0 && initial.leads.length > 0) {
        await prisma.lead.createMany({
          data: initial.leads.map((l: any) => sanitizeRecord('leads', l)),
          skipDuplicates: true,
        });
      }
    } catch (err) {
      seedPromise = null;
      throw err;
    }
  })();
  return seedPromise;
}

export const prismaRepo = {
  async get(collection: string): Promise<any[]> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    const hasCreatedAt = collection !== 'organisationSettings';
    return delegate.findMany(
      hasCreatedAt ? { orderBy: { createdAt: 'desc' } } : undefined
    );
  },

  async find(collection: string, where: Record<string, any>): Promise<any | null> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    return delegate.findFirst({ where });
  },

  async findById(collection: string, id: string): Promise<any | null> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    try {
      return await delegate.findUnique({ where: { id } });
    } catch {
      return null;
    }
  },

  async insert(collection: string, item: any): Promise<any> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    return delegate.create({ data: sanitizeRecord(collection, item) });
  },

  async insertMany(collection: string, items: any[]): Promise<any[]> {
    await ensurePostgresSeeded();
    if (items.length === 0) return [];
    const delegate = getDelegate(collection);
    const sanitized = items.map((item) => sanitizeRecord(collection, item));
    await prisma.$transaction(async (tx) => {
      const txDelegate = (tx as any)[COLLECTION_MODEL_MAP[collection]];
      await txDelegate.createMany({
        data: sanitized,
        skipDuplicates: true,
      });
    });
    return sanitized;
  },

  async update(collection: string, id: string, patch: any): Promise<any | null> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    const cleanPatch = { ...patch };
    delete cleanPatch.id;
    delete cleanPatch.createdAt;
    delete cleanPatch.updatedAt;
    try {
      return await delegate.update({
        where: { id },
        data: cleanPatch,
      });
    } catch {
      return null;
    }
  },

  async delete(collection: string, id: string): Promise<boolean> {
    await ensurePostgresSeeded();
    const delegate = getDelegate(collection);
    try {
      await delegate.delete({ where: { id } });
      return true;
    } catch {
      return false;
    }
  },

  async getAll(): Promise<Record<string, any>> {
    await ensurePostgresSeeded();
    const [
      organisations,
      authorisedUsers,
      organisationSettings,
      employees,
      leads,
      customers,
      tasks,
      todos,
      calendarEvents,
      reminders,
      notifications,
      marketingCampaigns,
      callLogs,
      notes,
      invoices,
      chatChannels,
      chatMessages,
      supportTickets,
      automationWorkflows,
      workflowRuns,
      integrations,
      activityLogs,
      enquiries,
      subscription,
      billingHistory,
      formFields,
      deletedLeadsCount,
    ] = await Promise.all([
      prisma.organisation.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.authorisedUser.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.organisationSettings.findMany(),
      prisma.employee.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.lead.findMany({
        where: { OR: [{ deletedAt: null }, { deletedAt: '' }] },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.customer.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.task.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.todo.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.calendarEvent.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.reminder.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.notification.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
      prisma.marketingCampaign.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.callLog.findMany({
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          orgId: true,
          providerCallId: true,
          bLegCallUuid: true,
          provider: true,
          employeeId: true,
          leadId: true,
          customerId: true,
          callerId: true,
          contact: true,
          company: true,
          operationalCompany: true,
          campaignId: true,
          phone: true,
          agent: true,
          direction: true,
          technicalResult: true,
          disposition: true,
          duration: true,
          startTime: true,
          answeredTime: true,
          endTime: true,
          timestamp: true,
          providerRecordingUrl: true,
          recordingUrl: true,
          recordingId: true,
          recordingFormat: true,
          recordingTimestamp: true,
          recordingDuration: true,
          recordingStatus: true,
          date: true,
          followUp: true,
          notes: true,
          createdAt: true,
          updatedAt: true,
        },
      }),
      prisma.note.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.invoice.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.chatChannel.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.chatMessage.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.supportTicket.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.automationWorkflow.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.workflowRun.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.integration.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.activityLog.findMany({ orderBy: { createdAt: 'desc' }, take: 200 }),
      prisma.enquiry.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.subscription.findMany(),
      prisma.billingHistory.findMany({ orderBy: { createdAt: 'desc' } }),
      prisma.formField.findMany({ orderBy: { createdAt: 'asc' } }),
      prisma.lead.count({ where: { deletedAt: { not: '' }, NOT: { deletedAt: null } } }),
    ]);

    return {
      organisations,
      authorisedUsers,
      organisationSettings,
      employees,
      leads,
      customers,
      tasks,
      todos,
      calendarEvents,
      reminders,
      notifications,
      marketingCampaigns,
      callLogs,
      notes,
      invoices,
      chatChannels,
      chatMessages,
      supportTickets,
      automationWorkflows,
      workflowRuns,
      integrations,
      activityLogs,
      enquiries,
      subscriptions: subscription,
      billingHistory,
      formFields,
      deletedLeadsCount,
    };
  },

  async bulkAssignLeads(opts: {
    allocations: Array<{ owner: string; leadIds: string[] }>;
    assignedBy: string;
    category?: string;
  }) {
    await ensurePostgresSeeded();
    const ownerByLeadId = new Map<string, string>();
    for (const group of opts.allocations) {
      for (const id of group.leadIds) ownerByLeadId.set(id, group.owner);
    }
    const allIds = Array.from(ownerByLeadId.keys());
    const existing = await prisma.lead.findMany({ where: { id: { in: allIds } } });
    if (existing.length !== allIds.length) {
      const found = new Set(existing.map((l) => l.id));
      const missingCount = allIds.filter((id) => !found.has(id)).length;
      throw Object.assign(new Error(`${missingCount} selected lead(s) could not be found. No changes were applied.`), {
        statusCode: 404,
      });
    }

    const now = new Date().toISOString();
    const updatedItems = await prisma.$transaction(
      async (tx) => {
        const results: any[] = [];
        const CHUNK = 25;
        for (let i = 0; i < existing.length; i += CHUNK) {
          const slice = existing.slice(i, i + CHUNK);
          const chunkResults = await Promise.all(
            slice.map((lead) => {
              const targetOwner = ownerByLeadId.get(lead.id) || '';
              const prevOwner = lead.owner || 'Unassigned';
              const nextOwnerLabel = targetOwner || 'Unassigned';
              let nextStatus = lead.status;
              if (targetOwner && lead.status === 'New') nextStatus = 'Assigned';
              else if (!targetOwner && lead.status === 'Assigned') nextStatus = 'New';

              const prevHistory = Array.isArray(lead.assignmentHistory) ? (lead.assignmentHistory as any[]) : [];
              const historyEntry = {
                from: prevOwner,
                to: nextOwnerLabel,
                assigned_by: opts.assignedBy,
                assigned_to: nextOwnerLabel,
                company_id: lead.operationalCompany || '',
                assigned_at: now,
                at: now,
                by: opts.assignedBy,
              };

              return tx.lead.update({
                where: { id: lead.id },
                data: {
                  owner: targetOwner,
                  assignedAt: now,
                  status: nextStatus,
                  assignmentHistory: [historyEntry, ...prevHistory],
                },
              });
            })
          );
          results.push(...chunkResults);
        }

        const summaryText = opts.allocations
          .map((g) => `${g.leadIds.length} → ${g.owner || 'Unassigned'}`)
          .join(', ');

        await tx.activityLog.create({
          data: {
            id: crypto.randomUUID(),
            who: opts.assignedBy,
            what: `bulk allocated ${results.length} lead(s) (${summaryText})`,
            target: opts.category ? `Category: ${opts.category}` : `${results.length} leads`,
            type: 'leads',
            time: now,
          },
        });

        return results;
      },
      { maxWait: 10000, timeout: 30000 }
    );

    return updatedItems;
  },
};
