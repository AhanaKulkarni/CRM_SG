import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { localDb } from '@/db';
import { validateLeadCandidate } from '@/lib/leadImport';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    const defaultOwner = typeof body?.defaultOwner === 'string' ? body.defaultOwner.trim() : '';

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No lead rows provided for import.' }, { status: 400 });
    }

    const isCaller = user.role === 'Caller';
    const existingLeads = localDb.get('leads') || [];
    const acceptedBatch: any[] = [];
    const failedRows: Array<{ rowNumber: number; status: string; reason: string; lead: any }> = [];

    let duplicates = 0;
    let invalid = 0;

    for (let i = 0; i < rows.length; i++) {
      const entry = rows[i] || {};
      const rowNumber = Number(entry.rowNumber) || i + 1;
      const rawLead = entry.lead || entry;

      const owner = isCaller ? user.name : String(rawLead.owner || defaultOwner || '').trim();
      const candidate = {
        ...rawLead,
        name: String(rawLead.name || '').trim(),
        company: String(rawLead.company || 'Direct Lead').trim() || 'Direct Lead',
        email: String(rawLead.email || '').trim(),
        phone: String(rawLead.phone || '').trim(),
        city: String(rawLead.city || '').trim(),
        source: String(rawLead.source || 'Website').trim() || 'Website',
        priority: String(rawLead.priority || 'Medium').trim() || 'Medium',
        value: Number(rawLead.value) || 50000,
        owner,
        status: owner ? 'Assigned' : String(rawLead.status || 'New'),
        notes: String(rawLead.notes || '').trim(),
        created: String(rawLead.created || new Date().toISOString().slice(0, 10)),
      };

      const check = validateLeadCandidate(candidate, existingLeads, acceptedBatch);
      if (check.status === 'duplicate') {
        duplicates++;
        failedRows.push({
          rowNumber,
          status: 'Duplicate',
          reason: check.reason || 'Duplicate lead',
          lead: candidate,
        });
        continue;
      }
      if (check.status === 'invalid') {
        invalid++;
        failedRows.push({
          rowNumber,
          status: 'Invalid',
          reason: check.reason || 'Invalid lead data',
          lead: candidate,
        });
        continue;
      }

      acceptedBatch.push(candidate);
    }

    const createdItems = acceptedBatch.length > 0 ? localDb.insertMany('leads', acceptedBatch) : [];

    if (createdItems.length > 0) {
      localDb.insert('activityLogs', {
        who: user.name,
        what: `bulk imported ${createdItems.length} lead(s)`,
        target: `${createdItems.length} imported · ${duplicates} duplicate · ${invalid} invalid`,
        type: 'leads',
        time: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      success: true,
      total: rows.length,
      imported: createdItems.length,
      duplicates,
      invalid,
      failed: 0,
      items: createdItems,
      failedRows,
    });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Bulk lead import failed' },
      { status: 500 }
    );
  }
}
