import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { LeadDuplicateIndex, validateLeadCandidate } from '@/lib/leadImport';

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = await request.json();
    const rows = Array.isArray(body?.rows) ? body.rows : [];
    const defaultOwner = typeof body?.defaultOwner === 'string' ? body.defaultOwner.trim() : '';
    const defaultCategory = typeof body?.defaultCategory === 'string' ? body.defaultCategory.trim() : '';
    const defaultOperationalCompanyRaw =
      typeof body?.defaultOperationalCompany === 'string' ? body.defaultOperationalCompany.trim() : '';
    const normalizeOpCompany = (val: string): string => {
      const low = val.trim().toLowerCase();
      if (low === 'brainneti' || low.includes('brainneti')) return 'BrainNeti';
      if (low === 'startappguru' || low.includes('startappguru')) return 'StartAppGuru';
      return '';
    };
    const defaultOperationalCompany = normalizeOpCompany(defaultOperationalCompanyRaw || defaultCategory);
    const duplicateMode: 'skip' | 'update_blank' =
      body?.duplicateMode === 'update_blank' ? 'update_blank' : 'skip';

    if (rows.length === 0) {
      return NextResponse.json({ error: 'No lead rows provided for import.' }, { status: 400 });
    }

    const isCaller = user.role === 'Caller';
    const rawExistingLeads = (await dbRepo.get('leads')) || [];
    const existingLeads = rawExistingLeads.filter((l: any) => !l.deletedAt);
    const crmIndex = new LeadDuplicateIndex(existingLeads);
    const batchIndex = new LeadDuplicateIndex([]);
    const acceptedBatch: any[] = [];
    const failedRows: Array<{ rowNumber: number; status: string; reason: string; lead: any }> = [];

    let crmDuplicates = 0;
    let fileDuplicates = 0;
    let invalid = 0;
    let needsReview = 0;
    let updated = 0;

    for (let i = 0; i < rows.length; i++) {
      const entry = rows[i] || {};
      const rowNumber = Number(entry.rowNumber) || i + 1;
      const rawLead = entry.lead || entry;

      const owner = isCaller ? user.name : String(rawLead.owner || defaultOwner || '').trim();
      const category = String(rawLead.category || defaultCategory || '').trim();
      const companyVal = String(rawLead.company || category || 'Direct Lead').trim() || 'Direct Lead';
      const opCompany =
        normalizeOpCompany(String(rawLead.operationalCompany || '')) ||
        normalizeOpCompany(companyVal) ||
        normalizeOpCompany(category) ||
        defaultOperationalCompany;
      const candidate = {
        ...rawLead,
        name: String(rawLead.name || '').trim(),
        company: companyVal,
        ...(category ? { category } : {}),
        ...(opCompany ? { operationalCompany: opCompany } : {}),
        email: String(rawLead.email || '').trim(),
        phone: String(rawLead.phone || '').trim(),
        city: String(rawLead.city || '').trim(),
        state: String(rawLead.state || '').trim(),
        country: String(rawLead.country || 'India').trim() || 'India',
        pincode: String(rawLead.pincode || '').trim(),
        locality: String(rawLead.locality || '').trim(),
        ...(rawLead.campaignName ? { campaignName: String(rawLead.campaignName).trim() } : {}),
        ...(rawLead.campaignId ? { campaignId: String(rawLead.campaignId).trim() } : {}),
        source: String(rawLead.source || 'Website').trim() || 'Website',
        priority: String(rawLead.priority || 'Medium').trim() || 'Medium',
        value: Number(rawLead.value) || 0,
        owner,
        status: owner ? 'Assigned' : String(rawLead.status || 'New'),
        notes: String(rawLead.notes || '').trim(),
        created: String(rawLead.created || new Date().toISOString().slice(0, 10)),
      };

      const check = validateLeadCandidate(candidate, crmIndex, batchIndex);
      if (check.status === 'duplicate') {
        if (check.dupSource === 'crm' && duplicateMode === 'update_blank') {
          const match = crmIndex.findMatch(candidate);
          if (match?.matched?.id) {
            const ex = match.matched;
            const patch: Record<string, any> = {};
            if (!ex.email && candidate.email) patch.email = candidate.email;
            if (!ex.city && candidate.city) patch.city = candidate.city;
            if ((!ex.company || ex.company === 'Direct Lead') && candidate.company !== 'Direct Lead') {
              patch.company = candidate.company;
            }
            if (!ex.category && category) patch.category = category;
            if (!ex.notes && candidate.notes) patch.notes = candidate.notes;
            if (Object.keys(patch).length > 0) {
              await dbRepo.update('leads', ex.id, patch);
              updated++;
              continue;
            }
          }
        }
        if (check.dupSource === 'file') fileDuplicates++;
        else crmDuplicates++;
        failedRows.push({
          rowNumber,
          status: check.dupSource === 'file' ? 'File Duplicate' : 'CRM Duplicate',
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

      if (check.status === 'needs_review') {
        needsReview++;
        candidate.status = 'Missing Phone';
        candidate.notes = [candidate.notes, 'Missing Phone — calling unavailable until a valid number is added']
          .filter(Boolean)
          .join(' | ');
      }

      acceptedBatch.push(candidate);
      batchIndex.add(candidate);
    }

    const createdItems = acceptedBatch.length > 0 ? await dbRepo.insertMany('leads', acceptedBatch) : [];
    const totalInDb = ((await dbRepo.get('leads')) || []).filter((l: any) => !l.deletedAt).length;

    if (createdItems.length > 0 || updated > 0) {
      await dbRepo.insert('activityLogs', {
        who: user.name,
        what: `bulk imported ${createdItems.length} lead(s)${updated > 0 ? ` & updated ${updated}` : ''}`,
        target: `${createdItems.length} imported · ${crmDuplicates + fileDuplicates} duplicate · ${invalid} invalid`,
        type: 'leads',
        time: new Date().toISOString(),
      });
    }

    return NextResponse.json({
      success: true,
      total: rows.length,
      imported: createdItems.length,
      updated,
      duplicates: crmDuplicates + fileDuplicates,
      crmDuplicates,
      fileDuplicates,
      invalid,
      needsReview,
      failed: 0,
      totalInDb,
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
