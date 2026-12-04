import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';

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

    // Validate all target owners (by name, email, or user/employee ID) and normalize to canonical name
    const employees = (await dbRepo.get('employees')) || [];
    const users = (await dbRepo.get('authorisedUsers')) || [];
    const ownerLookup = new Map<string, string>();
    for (const u of [...employees, ...users]) {
      const canonical = String(u?.name || '').trim();
      if (!canonical) continue;
      ownerLookup.set(canonical.toLowerCase(), canonical);
      if (u?.id) ownerLookup.set(String(u.id).trim().toLowerCase(), canonical);
      if (u?.email) ownerLookup.set(String(u.email).trim().toLowerCase(), canonical);
    }

    const ownerByLeadId = new Map<string, string>();
    for (const group of allocations) {
      let resolvedOwner = group.owner;
      if (group.owner) {
        const canonical = ownerLookup.get(group.owner.toLowerCase());
        if (!canonical) {
          return NextResponse.json(
            { error: `Invalid assignee "${group.owner}". Select a valid caller or Unassign.` },
            { status: 400 }
          );
        }
        resolvedOwner = canonical;
      }
      for (const id of group.leadIds) {
        if (ownerByLeadId.has(id)) {
          return NextResponse.json(
            { error: `Duplicate lead ID "${id}" across multiple allocation groups. Aborted.` },
            { status: 400 }
          );
        }
        ownerByLeadId.set(id, resolvedOwner);
      }
      group.owner = resolvedOwner;
    }

    const allLeads = (await dbRepo.get('leads')) || [];
    const foundIds = new Set(allLeads.filter((l: any) => ownerByLeadId.has(l.id)).map((l: any) => l.id));
    const missing = Array.from(ownerByLeadId.keys()).filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      return NextResponse.json(
        { error: `${missing.length} selected lead(s) could not be found. No changes were applied.` },
        { status: 404 }
      );
    }

    const updatedItems = await dbRepo.bulkAssignLeads({
      allocations,
      assignedBy: user.name,
      category: body?.category,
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
