import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { localDb } from '@/db';

interface AllocationGroup {
  owner: string;
  leadIds: string[];
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json(
      { error: 'Forbidden: Only Admin or Developer can bulk assign leads.' },
      { status: 403 }
    );
  }

  try {
    const body = await request.json();

    // Normalize both single-owner `{ leadIds, owner }` and multi-caller `{ allocations: [{ owner, leadIds }] }`
    let allocations: AllocationGroup[] = [];
    if (Array.isArray(body?.allocations)) {
      allocations = body.allocations.map((g: any) => ({
        owner: typeof g?.owner === 'string' ? g.owner.trim() : '',
        leadIds: Array.isArray(g?.leadIds)
          ? Array.from(new Set(g.leadIds.map((id: any) => String(id || '').trim()).filter(Boolean)))
          : [],
      }));
    } else {
      const rawIds: unknown[] = Array.isArray(body?.leadIds) ? body.leadIds : [];
      const leadIds = Array.from(
        new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
      );
      const targetOwner = typeof body?.owner === 'string' ? body.owner.trim() : '';
      if (leadIds.length > 0) {
        allocations = [{ owner: targetOwner, leadIds }];
      }
    }

    allocations = allocations.filter((g) => g.leadIds.length > 0);
    if (allocations.length === 0) {
      return NextResponse.json({ error: 'Please select at least one lead to assign.' }, { status: 400 });
    }

    // Validate all target owners and ensure zero duplicate leadIds across groups
    const employees = localDb.get('employees') || [];
    const users = localDb.get('authorisedUsers') || [];
    const validNames = new Set(
      [...employees, ...users].map((u: any) => String(u.name || '').trim()).filter(Boolean)
    );

    const ownerByLeadId = new Map<string, string>();
    for (const group of allocations) {
      if (group.owner && !validNames.has(group.owner)) {
        return NextResponse.json(
          { error: `Invalid assignee "${group.owner}". Select a valid caller or Unassign.` },
          { status: 400 }
        );
      }
      for (const id of group.leadIds) {
        if (ownerByLeadId.has(id)) {
          return NextResponse.json(
            { error: `Duplicate lead ID "${id}" across multiple allocation groups. Aborted.` },
            { status: 400 }
          );
        }
        ownerByLeadId.set(id, group.owner);
      }
    }

    const allLeads = localDb.get('leads') || [];
    const foundIds = new Set(allLeads.filter((l: any) => ownerByLeadId.has(l.id)).map((l: any) => l.id));
    const missing = Array.from(ownerByLeadId.keys()).filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      return NextResponse.json(
        { error: `${missing.length} selected lead(s) could not be found. No changes were applied.` },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    const updatedItems: any[] = [];

    const nextLeads = allLeads.map((lead: any) => {
      if (!ownerByLeadId.has(lead.id)) return lead;

      const targetOwner = ownerByLeadId.get(lead.id) || '';
      const prevOwner = lead.owner || 'Unassigned';
      const nextOwnerLabel = targetOwner || 'Unassigned';
      let nextStatus = lead.status;
      if (targetOwner && lead.status === 'New') {
        nextStatus = 'Assigned';
      } else if (!targetOwner && lead.status === 'Assigned') {
        nextStatus = 'New';
      }

      const historyEntry = {
        from: prevOwner,
        to: nextOwnerLabel,
        at: now,
        by: user.name,
      };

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

    // Atomic single-write update for all allocated leads
    localDb.set('leads', nextLeads);

    const summaryText = allocations
      .map((g) => `${g.leadIds.length} → ${g.owner || 'Unassigned'}`)
      .join(', ');

    localDb.insert('activityLogs', {
      who: user.name,
      what: `bulk allocated ${updatedItems.length} lead(s) (${summaryText})`,
      target: body?.category ? `Category: ${body.category}` : `${updatedItems.length} leads`,
      type: 'leads',
      time: now,
    });

    return NextResponse.json({
      success: true,
      updatedCount: updatedItems.length,
      owner: allocations.length === 1 ? allocations[0].owner : 'Multiple',
      allocations: allocations.map((g) => ({ owner: g.owner, count: g.leadIds.length })),
      items: updatedItems,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Bulk lead assignment failed.' },
      { status: 500 }
    );
  }
}
