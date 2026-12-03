import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { localDb } from '@/db';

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
    const rawIds: unknown[] = Array.isArray(body?.leadIds) ? body.leadIds : [];
    const leadIds = Array.from(
      new Set(rawIds.map((id) => String(id || '').trim()).filter(Boolean))
    );
    const targetOwner = typeof body?.owner === 'string' ? body.owner.trim() : '';

    if (leadIds.length === 0) {
      return NextResponse.json({ error: 'Please select at least one lead to assign.' }, { status: 400 });
    }

    // Validate targetOwner if assigning (empty string = Unassign)
    if (targetOwner) {
      const employees = localDb.get('employees') || [];
      const users = localDb.get('authorisedUsers') || [];
      const validNames = new Set(
        [...employees, ...users].map((u: any) => String(u.name || '').trim()).filter(Boolean)
      );
      if (!validNames.has(targetOwner)) {
        return NextResponse.json(
          { error: `Invalid assignee "${targetOwner}". Select a valid caller or Unassign.` },
          { status: 400 }
        );
      }
    }

    const allLeads = localDb.get('leads') || [];
    const idSet = new Set(leadIds);
    const foundIds = new Set(allLeads.filter((l: any) => idSet.has(l.id)).map((l: any) => l.id));
    const missing = leadIds.filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      return NextResponse.json(
        { error: `${missing.length} selected lead(s) could not be found. No changes were applied.` },
        { status: 404 }
      );
    }

    const now = new Date().toISOString();
    const updatedItems: any[] = [];

    const nextLeads = allLeads.map((lead: any) => {
      if (!idSet.has(lead.id)) return lead;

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

    // Atomic single-write update for all selected leads
    localDb.set('leads', nextLeads);

    localDb.insert('activityLogs', {
      who: user.name,
      what: targetOwner
        ? `bulk assigned ${updatedItems.length} lead(s) to ${targetOwner}`
        : `bulk unassigned ${updatedItems.length} lead(s)`,
      target: updatedItems
        .slice(0, 3)
        .map((l: any) => l.name)
        .join(', ') + (updatedItems.length > 3 ? ` +${updatedItems.length - 3} more` : ''),
      type: 'leads',
      time: now,
    });

    return NextResponse.json({
      success: true,
      updatedCount: updatedItems.length,
      owner: targetOwner,
      items: updatedItems,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Bulk lead assignment failed.' },
      { status: 500 }
    );
  }
}
