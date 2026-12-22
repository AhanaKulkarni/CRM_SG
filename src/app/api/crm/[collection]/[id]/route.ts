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
    if (
      params.collection === 'employees' ||
      params.collection === 'users' ||
      params.collection === 'notes' ||
      params.collection === 'leads'
    ) {
      prevRecord = await dbRepo.find(colKey, (r: any) => r.id === params.id);
    }
    if (params.collection === 'leads' && prevRecord && patch.owner !== undefined && patch.owner !== prevRecord.owner) {
      const nowIso = new Date().toISOString();
      const prevOwner = prevRecord.owner || 'Unassigned';
      const nextOwner = String(patch.owner || '').trim() || 'Unassigned';
      const prevHist = Array.isArray(prevRecord.assignmentHistory) ? prevRecord.assignmentHistory : [];
      patch.assignedAt = nowIso;
      patch.assignmentHistory = [
        {
          from: prevOwner,
          to: nextOwner,
          assigned_by: user.name,
          assigned_to: nextOwner,
          company_id: prevRecord.operationalCompany || '',
          assigned_at: nowIso,
          at: nowIso,
          by: user.name,
        },
        ...prevHist,
      ];
    }
    if (params.collection === 'notes') {
      if (!prevRecord) {
        return NextResponse.json({ error: 'Note not found' }, { status: 404 });
      }
      const isNoteOwner =
        (prevRecord.authorId && prevRecord.authorId === user.id) ||
        String(prevRecord.author || '').trim().toLowerCase() === String(user.name || '').trim().toLowerCase();
      const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
      if (!isPrivileged && !isNoteOwner) {
        return NextResponse.json({ error: 'Forbidden: You can only edit your own notes.' }, { status: 403 });
      }
      if (!isPrivileged && (prevRecord.type === 'Call' || prevRecord.callId)) {
        return NextResponse.json({ error: 'Forbidden: Historical call notes cannot be overwritten.' }, { status: 403 });
      }
      const nowIso = new Date().toISOString();
      const prevHistory = Array.isArray(prevRecord.editHistory) ? prevRecord.editHistory : [];
      if (typeof patch.body === 'string' && patch.body !== prevRecord.body) {
        patch.editHistory = [
          ...prevHistory,
          { previousBody: prevRecord.body, editedBy: user.name, editedAt: nowIso },
        ];
        patch.editedBy = user.name;
        patch.editedAt = nowIso;
        await dbRepo.insert('activityLogs', {
          who: user.name,
          what: 'edited note',
          target: prevRecord.related || prevRecord.leadId || 'Lead',
          type: 'notes',
          time: nowIso,
        });
      }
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
    if (params.collection === 'leads') {
      if (user.role !== 'Admin' && user.role !== 'Developer') {
        return NextResponse.json(
          { error: 'Forbidden: Only Admin or Developer can delete leads.' },
          { status: 403 }
        );
      }
      const existingLead = await dbRepo.find('leads', (l: any) => l.id === params.id);
      if (!existingLead) {
        return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
      }
      const url = new URL(request.url);
      const permanent = url.searchParams.get('permanent') === 'true';
      if (permanent) {
        if (!existingLead.deletedAt) {
          return NextResponse.json(
            { error: 'Lead must be moved to Trash before permanent deletion.' },
            { status: 400 }
          );
        }
        const ok = await dbRepo.delete('leads', params.id);
        if (!ok) return NextResponse.json({ error: 'Lead not found' }, { status: 404 });
        await dbRepo.insert('activityLogs', {
          who: user.name,
          what: 'permanently deleted lead',
          target: existingLead.name || existingLead.company || params.id,
          type: 'leads',
          time: new Date().toISOString(),
        });
        return NextResponse.json({ success: true, mode: 'permanent' });
      }
      const nowIso = new Date().toISOString();
      await dbRepo.update('leads', params.id, {
        deletedAt: nowIso,
        deletedBy: user.name,
      });
      await dbRepo.insert('activityLogs', {
        who: user.name,
        what: 'moved lead to Trash',
        target: existingLead.name || existingLead.company || params.id,
        type: 'leads',
        time: nowIso,
      });
      return NextResponse.json({ success: true, mode: 'soft', deletedAt: nowIso });
    }
    if (params.collection === 'notes') {
      const existingNote = await dbRepo.find('notes', (n: any) => n.id === params.id);
      if (!existingNote) {
        return NextResponse.json({ error: 'Note not found' }, { status: 404 });
      }
      const isNoteOwner =
        (existingNote.authorId && existingNote.authorId === user.id) ||
        String(existingNote.author || '').trim().toLowerCase() === String(user.name || '').trim().toLowerCase();
      const isPrivileged = user.role === 'Admin' || user.role === 'Developer';
      if (!isPrivileged && !isNoteOwner) {
        return NextResponse.json({ error: 'Forbidden: You can only delete your own notes.' }, { status: 403 });
      }
      if (!isPrivileged && (existingNote.type === 'Call' || existingNote.callId)) {
        return NextResponse.json({ error: 'Forbidden: Historical call notes cannot be deleted.' }, { status: 403 });
      }
      await dbRepo.insert('activityLogs', {
        who: user.name,
        what: 'deleted note',
        target: existingNote.related || existingNote.leadId || 'Lead',
        type: 'notes',
        time: new Date().toISOString(),
      });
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
