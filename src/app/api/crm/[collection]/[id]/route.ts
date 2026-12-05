import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { isLeadOwnedByUser } from '@/lib/rbac';

const VALID_COLLECTIONS: Record<string, string> = {
  leads: 'leads',
  customers: 'customers',
  employees: 'employees',
  tasks: 'tasks',
  todos: 'todos',
  events: 'calendarEvents',
  reminders: 'reminders',
  notifications: 'notifications',
  campaigns: 'marketingCampaigns',
  calls: 'callLogs',
  notes: 'notes',
  invoices: 'invoices',
  channels: 'chatChannels',
  messages: 'chatMessages',
  tickets: 'supportTickets',
  workflows: 'automationWorkflows',
  runs: 'workflowRuns',
  integrations: 'integrations',
  activity: 'activityLogs',
  enquiries: 'enquiries',
  orgs: 'organisations',
};

export async function PUT(
  request: Request,
  { params }: { params: { collection: string; id: string } }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const colKey = VALID_COLLECTIONS[params.collection];
  if (!colKey) {
    return NextResponse.json({ error: 'Invalid collection' }, { status: 400 });
  }

  if (['orgs', 'integrations'].includes(params.collection) && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Developer access required.' }, { status: 403 });
  }
  if (params.collection === 'employees' && user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }

  if (['orgs', 'integrations'].includes(params.collection) && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Developer access required.' }, { status: 403 });
  }
  if (params.collection === 'employees' && user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }

  try {
    const patch = await request.json();
    if (user.role === 'Caller' && params.collection === 'leads') {
      const existing = await dbRepo.find('leads', (l: any) => l.id === params.id);
      const employees = (await dbRepo.get('employees')) || [];
      if (!existing || !isLeadOwnedByUser(existing, user, employees)) {
        return NextResponse.json(
          { error: 'Forbidden: You can only update leads assigned to you.' },
          { status: 403 }
        );
      }
      delete patch.owner;
      delete patch.assignmentHistory;
    }
    let prevRecord: any = null;
    if (params.collection === 'employees' || params.collection === 'users') {
      prevRecord = await dbRepo.find(colKey, (r: any) => r.id === params.id);
    }
    const updated = await dbRepo.update(colKey, params.id, patch);
    if (!updated) {
      return NextResponse.json({ error: 'Record not found' }, { status: 404 });
    }

    // Sync editable employee display name across authorisedUsers, employees, leads, and callLogs
    if ((params.collection === 'employees' || params.collection === 'users') && patch.name && prevRecord?.name && patch.name !== prevRecord.name) {
      const newName = String(patch.name).trim();
      const oldName = String(prevRecord.name).trim();
      const targetEmail = String(prevRecord.email || updated.email || '').trim().toLowerCase();

      if (targetEmail) {
        const otherCol = params.collection === 'employees' ? 'authorisedUsers' : 'employees';
        const match = await dbRepo.find(otherCol, (r: any) => String(r.email || '').trim().toLowerCase() === targetEmail);
        if (match && match.name !== newName) {
          await dbRepo.update(otherCol, match.id, { name: newName });
        }
      }
      const allLeads = (await dbRepo.get('leads')) || [];
      for (const l of allLeads) {
        if (String(l.owner || '').trim() === oldName) {
          await dbRepo.update('leads', l.id, { owner: newName });
        }
      }
      const allCalls = (await dbRepo.get('callLogs')) || [];
      for (const c of allCalls) {
        if (String(c.agent || '').trim() === oldName) {
          await dbRepo.update('callLogs', c.id, { agent: newName });
        }
      }
    }
    let activity: any = null;
    if (params.collection === 'leads' || params.collection === 'calls') {
      const targetName = updated.name || updated.company || updated.contact || params.id;
      const actionParts: string[] = [];
      if (patch.status) actionParts.push(`status → ${patch.status}`);
      if (patch.disposition) actionParts.push(`outcome → ${patch.disposition}`);
      if (patch.followUp) actionParts.push(`follow-up → ${patch.followUp}`);
      if (actionParts.length > 0) {
        activity = await dbRepo.insert('activityLogs', {
          who: user.name,
          what: `updated ${params.collection.slice(0, -1)} (${actionParts.join(', ')})`,
          target: targetName,
          type: params.collection,
          time: new Date().toISOString(),
        });
      }
    }

    return NextResponse.json({ success: true, item: updated, activity });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: { collection: string; id: string } }
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const colKey = VALID_COLLECTIONS[params.collection];
  if (!colKey) {
    return NextResponse.json({ error: 'Invalid collection' }, { status: 400 });
  }

  if (['orgs', 'integrations'].includes(params.collection) && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Developer access required.' }, { status: 403 });
  }
  if (params.collection === 'employees' && user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }

  if (['orgs', 'integrations'].includes(params.collection) && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Developer access required.' }, { status: 403 });
  }
  if (params.collection === 'employees' && user.role !== 'Admin' && user.role !== 'Developer') {
    return NextResponse.json({ error: 'Forbidden: Admin or Developer access required.' }, { status: 403 });
  }

  try {
    if (user.role === 'Caller' && params.collection === 'leads') {
      return NextResponse.json(
        { error: 'Forbidden: Callers cannot delete leads.' },
        { status: 403 }
      );
    }
    const success = await dbRepo.delete(colKey, params.id);
    if (!success) {
      return NextResponse.json({ error: 'Record not found' }, { status: 404 });
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
