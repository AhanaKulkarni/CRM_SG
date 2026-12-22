import crypto from 'crypto';
import { localDb } from './index';
import { prismaRepo } from './prismaRepo';
import { isPostgresConfigured } from '@/lib/prisma';

function assertDbBackend(): 'postgres' | 'local' {
  if (isPostgresConfigured()) return 'postgres';
  const isProd = process.env.VERCEL === '1' || process.env.NODE_ENV === 'production';
  if (isProd) {
    throw new Error(
      'PostgreSQL DATABASE_URL is required in production. Configure DATABASE_URL and DIRECT_URL in Vercel environment variables.'
    );
  }
  return 'local';
}

export const dbRepo = {
  backend: () => assertDbBackend(),

  async get(collection: string): Promise<any[]> {
    if (assertDbBackend() === 'postgres') return prismaRepo.get(collection);
    return localDb.get(collection);
  },

  async find(collection: string, predicate: (item: any) => boolean): Promise<any | null> {
    const list = await this.get(collection);
    return list.find(predicate) || null;
  },

  async findById(collection: string, id: string): Promise<any | null> {
    if (assertDbBackend() === 'postgres') return prismaRepo.findById(collection, id);
    const list = localDb.get(collection);
    return list.find((x: any) => x.id === id) || null;
  },

  async filter(collection: string, predicate: (item: any) => boolean): Promise<any[]> {
    const list = await this.get(collection);
    return list.filter(predicate);
  },

  async insert(collection: string, item: any): Promise<any> {
    if (assertDbBackend() === 'postgres') return prismaRepo.insert(collection, item);
    return localDb.insert(collection, item);
  },

  async insertMany(collection: string, items: any[]): Promise<any[]> {
    if (assertDbBackend() === 'postgres') return prismaRepo.insertMany(collection, items);
    return localDb.insertMany(collection, items);
  },

  async update(collection: string, id: string, patch: any): Promise<any | null> {
    if (assertDbBackend() === 'postgres') return prismaRepo.update(collection, id, patch);
    return localDb.update(collection, id, patch);
  },

  async delete(collection: string, id: string): Promise<boolean> {
    if (assertDbBackend() === 'postgres') return prismaRepo.delete(collection, id);
    return localDb.delete(collection, id);
  },

  async getAll(): Promise<Record<string, any>> {
    if (assertDbBackend() === 'postgres') return prismaRepo.getAll();
    return localDb.getAll();
  },

  async bulkAssignLeads(opts: {
    allocations: Array<{ owner: string; leadIds: string[] }>;
    assignedBy: string;
    category?: string;
  }): Promise<any[]> {
    if (assertDbBackend() === 'postgres') return prismaRepo.bulkAssignLeads(opts);

    const ownerByLeadId = new Map<string, string>();
    for (const g of opts.allocations) {
      for (const id of g.leadIds) ownerByLeadId.set(id, g.owner);
    }
    const allLeads = localDb.get('leads') || [];
    const foundIds = new Set(allLeads.filter((l: any) => ownerByLeadId.has(l.id)).map((l: any) => l.id));
    const missing = Array.from(ownerByLeadId.keys()).filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw Object.assign(new Error(`${missing.length} selected lead(s) could not be found. No changes were applied.`), {
        statusCode: 404,
      });
    }

    const now = new Date().toISOString();
    const updatedItems: any[] = [];
    const nextLeads = allLeads.map((lead: any) => {
      if (!ownerByLeadId.has(lead.id)) return lead;
      const targetOwner = ownerByLeadId.get(lead.id) || '';
      const prevOwner = lead.owner || 'Unassigned';
      const nextOwnerLabel = targetOwner || 'Unassigned';
      let nextStatus = lead.status;
      if (targetOwner && lead.status === 'New') nextStatus = 'Assigned';
      else if (!targetOwner && lead.status === 'Assigned') nextStatus = 'New';

      const historyEntry = { from: prevOwner, to: nextOwnerLabel, at: now, by: opts.assignedBy };
      const updated = {
        ...lead,
        owner: targetOwner,
        status: nextStatus,
        assignmentHistory: [historyEntry, ...(Array.isArray(lead.assignmentHistory) ? lead.assignmentHistory : [])],
        updatedAt: now,
      };
      updatedItems.push(updated);
      return updated;
    });

    localDb.set('leads', nextLeads);
    const summaryText = opts.allocations.map((g) => `${g.leadIds.length} → ${g.owner || 'Unassigned'}`).join(', ');
    localDb.insert('activityLogs', {
      id: crypto.randomUUID(),
      who: opts.assignedBy,
      what: `bulk allocated ${updatedItems.length} lead(s) (${summaryText})`,
      target: opts.category ? `Category: ${opts.category}` : `${updatedItems.length} leads`,
      type: 'leads',
      time: now,
    });
    return updatedItems;
  },
};
