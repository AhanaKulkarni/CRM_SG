import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { isPostgresConfigured, prisma } from '@/lib/prisma';
import { dbRepo } from '@/db/repo';

export async function POST(request: Request) {
  const session = await getSessionUser();
  if (!session || (session.role !== 'Admin' && session.role !== 'Developer')) {
    return NextResponse.json({ error: 'Admin or Developer access required.' }, { status: 403 });
  }

  const body = await request.json().catch(() => ({}));
  const { leadIds = [], operationalCompany, campaignId, campaignName } = body || {};

  if (!Array.isArray(leadIds) || leadIds.length === 0) {
    return NextResponse.json({ error: 'Select at least one lead.' }, { status: 400 });
  }

  const patch: Record<string, any> = {
    updatedBy: session.name,
    lastUpdatedAt: new Date().toISOString(),
  };
  if (typeof operationalCompany === 'string' && ['', 'BrainNeti', 'StartAppGuru'].includes(operationalCompany)) {
    patch.operationalCompany = operationalCompany;
  }
  if (typeof campaignId === 'string') patch.campaignId = campaignId;
  if (typeof campaignName === 'string') patch.campaignName = campaignName;

  if (isPostgresConfigured()) {
    const res = await prisma.lead.updateMany({
      where: { id: { in: leadIds } },
      data: patch,
    });
    await dbRepo.insert('activityLogs', {
      who: session.name,
      what: `mapped ${res.count} lead(s) to ${operationalCompany || campaignName || 'company review'}`,
      target: operationalCompany || campaignName || 'Leads',
      type: 'company_mapping',
      time: new Date().toISOString(),
    });
    return NextResponse.json({ success: true, updatedCount: res.count });
  }

  let updatedCount = 0;
  for (const id of leadIds) {
    const u = await dbRepo.update('leads', id, patch);
    if (u) updatedCount++;
  }
  return NextResponse.json({ success: true, updatedCount });
}
