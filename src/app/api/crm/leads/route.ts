import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { dbRepo } from '@/db/repo';
import { prisma, isPostgresConfigured } from '@/lib/prisma';
import {
  isLeadOwnedByUser,
  isRecordAllowedForCallerCompany,
  resolveUserOperationalCompany,
} from '@/lib/rbac';

const CLOSED_STATUSES = new Set(['Won', 'Lost', 'Converted', 'Not Interested', 'Do Not Call']);

function toIstDateStr(raw: unknown): string {
  if (!raw) return '';
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  // Format in Asia/Kolkata YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function getLeadCategory(l: any): string {
  if (l?.category && String(l.category).trim()) return String(l.category).trim();
  if (l?.company && l.company !== 'Direct Lead') return String(l.company).trim();
  return 'Direct Lead';
}

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const pageRaw = Number(searchParams.get('page') || 1);
    const pageSizeRaw = Number(searchParams.get('pageSize') || 50);
    const pageSize = [25, 50, 100, 200].includes(pageSizeRaw)
      ? pageSizeRaw
      : Math.min(200, Math.max(10, Number.isFinite(pageSizeRaw) ? pageSizeRaw : 50));

    const company = (searchParams.get('company') || '').trim();
    const campaign = (searchParams.get('campaign') || '').trim();
    const owner = (searchParams.get('owner') || '').trim();
    const assignedState = (searchParams.get('assignedState') || '').trim().toLowerCase();
    const status = (searchParams.get('status') || '').trim();
    const source = (searchParams.get('source') || '').trim();
    const category = (searchParams.get('category') || '').trim();
    const priority = (searchParams.get('priority') || '').trim();
    const location = (searchParams.get('location') || '').trim();
    const dateFrom = (searchParams.get('dateFrom') || '').trim();
    const dateTo = (searchParams.get('dateTo') || '').trim();
    const assignedFrom = (searchParams.get('assignedFrom') || '').trim();
    const assignedTo = (searchParams.get('assignedTo') || '').trim();
    const search = (searchParams.get('search') || '').trim().toLowerCase();
    const junkFilter = (searchParams.get('junkFilter') || '').trim();
    const includeDeleted = (searchParams.get('includeDeleted') || '').trim();
    const idsOnly = searchParams.get('idsOnly') === 'true';

    if (includeDeleted === 'only' && user.role !== 'Admin' && user.role !== 'Developer') {
      return NextResponse.json({ error: 'Forbidden: Trash is accessible only to Admin and Developer.' }, { status: 403 });
    }

    const [allLeads, employees, authorisedUsers] = await Promise.all([
      isPostgresConfigured()
        ? prisma.lead.findMany({
            where:
              includeDeleted === 'only'
                ? { deletedAt: { not: '' }, NOT: { deletedAt: null } }
                : { OR: [{ deletedAt: null }, { deletedAt: '' }] },
            orderBy: { createdAt: 'desc' },
          })
        : dbRepo.get('leads'),
      dbRepo.get('employees'),
      dbRepo.get('authorisedUsers'),
    ]);

    const callerCompany = resolveUserOperationalCompany(user, [
      ...(authorisedUsers || []),
      ...(employees || []),
    ]);

    let permitted = ((allLeads || []) as any[]).filter((l) =>
      includeDeleted === 'only' ? Boolean(l.deletedAt) : !l.deletedAt
    );
    if (user.role === 'Caller') {
      permitted = permitted.filter(
        (l) =>
          isLeadOwnedByUser(l, user, employees || []) &&
          isRecordAllowedForCallerCompany(l.operationalCompany, callerCompany)
      );
    }

    // Sort newest first by createdAt / created
    permitted = [...permitted].sort((a, b) => {
      const ta = new Date(a?.createdAt || a?.created || 0).getTime();
      const tb = new Date(b?.createdAt || b?.created || 0).getTime();
      return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0);
    });

    const callerOptions = Array.from(
      new Set([
        ...(employees || [])
          .filter((e: any) => e.role === 'Caller')
          .map((e: any) => e.name)
          .filter(Boolean),
        ...permitted.map((l: any) => l.owner).filter(Boolean),
      ])
    );

    const facets = {
      companies: ['BrainNeti', 'StartAppGuru', 'Needs Review'],
      campaigns: Array.from(
        new Set(permitted.map((l: any) => l.campaignName).filter(Boolean))
      ),
      locations: Array.from(
        new Set(
          permitted
            .map((l: any) => l.city || l.state || l.country)
            .filter((v: any) => Boolean(v && String(v).trim()))
        )
      ).slice(0, 150),
      categories: Array.from(new Set(permitted.map((l: any) => getLeadCategory(l)).filter(Boolean))).slice(0, 150),
      owners: ['Unassigned', ...callerOptions],
      sources: Array.from(new Set(permitted.map((l: any) => l.source).filter(Boolean))),
      statuses: Array.from(new Set(permitted.map((l: any) => l.status).filter(Boolean))),
    };

    // Build duplicate phone/email frequency maps for junkFilter when requested
    const phoneCounts = new Map<string, number>();
    const emailCounts = new Map<string, number>();
    if (junkFilter === 'duplicate' || junkFilter === 'any_junk') {
      for (const l of permitted) {
        const pd = String(l.phone || '').replace(/\D/g, '').slice(-10);
        if (pd.length === 10) phoneCounts.set(pd, (phoneCounts.get(pd) || 0) + 1);
        const em = String(l.email || '').trim().toLowerCase();
        if (em) emailCounts.set(em, (emailCounts.get(em) || 0) + 1);
      }
    }

    const filtered = permitted.filter((l: any) => {
      if (junkFilter) {
        const rawName = String(l.name || '').trim();
        const nameLower = rawName.toLowerCase();
        const isMissingName =
          !rawName ||
          nameLower === '?' ||
          nameLower === 'brainneti' ||
          nameLower === 'brain neti' ||
          nameLower === 'startappguru' ||
          nameLower === 'name not provided';
        const rawPhone = String(l.phone || '').trim();
        const digits = rawPhone.replace(/\D/g, '');
        const isMissingPhone = !rawPhone || l.status === 'Missing Phone';
        const isInvalidPhone =
          Boolean(rawPhone) &&
          (digits.length < 10 || digits.length > 15 || /^(\d)\1+$/.test(digits));
        const pd10 = digits.slice(-10);
        const em = String(l.email || '').trim().toLowerCase();
        const isDuplicate =
          (pd10.length === 10 && (phoneCounts.get(pd10) || 0) > 1) ||
          (Boolean(em) && (emailCounts.get(em) || 0) > 1);
        const isIncomplete =
          isMissingName || isMissingPhone || isInvalidPhone || (!em && !String(l.city || '').trim());

        if (junkFilter === 'missing_name' && !isMissingName) return false;
        if (junkFilter === 'missing_phone' && !isMissingPhone) return false;
        if (junkFilter === 'invalid_phone' && !isInvalidPhone) return false;
        if (junkFilter === 'duplicate' && !isDuplicate) return false;
        if (junkFilter === 'incomplete' && !isIncomplete) return false;
        if (
          junkFilter === 'any_junk' &&
          !isMissingName &&
          !isMissingPhone &&
          !isInvalidPhone &&
          !isDuplicate
        ) {
          return false;
        }
      }
      if (company && user.role !== 'Caller') {
        const op = String(l.operationalCompany || '').trim().toLowerCase();
        if (company === 'Needs Review') {
          if (op) return false;
        } else if (company.toLowerCase() === 'startappguru') {
          if (op === 'brainneti') return false;
          if (!op) {
            const cat = String(l.category || l.company || '').trim().toLowerCase();
            if (cat === 'brainneti' || cat.includes('brainneti')) return false;
          } else if (op !== 'startappguru') {
            return false;
          }
        } else if (op !== company.toLowerCase()) {
          return false;
        }
      }

      if (campaign) {
        if (String(l.campaignName || '').trim().toLowerCase() !== campaign.toLowerCase()) return false;
      }

      if (owner) {
        if (owner === 'Unassigned') {
          if (String(l.owner || '').trim()) return false;
        } else if (String(l.owner || '').trim().toLowerCase() !== owner.toLowerCase()) {
          return false;
        }
      }

      if (assignedState === 'assigned') {
        if (!String(l.owner || '').trim()) return false;
      } else if (assignedState === 'unassigned') {
        if (String(l.owner || '').trim()) return false;
      }

      if (status && String(l.status || '').trim() !== status) return false;
      if (source && String(l.source || '').trim() !== source) return false;
      if (priority && String(l.priority || '').trim() !== priority) return false;
      if (category && getLeadCategory(l) !== category) return false;

      if (location) {
        const locLower = location.toLowerCase();
        const fields = [l.city, l.state, l.country, l.locality, l.pincode]
          .map((v) => String(v || '').trim().toLowerCase())
          .filter(Boolean);
        if (!fields.some((v) => v === locLower || v.includes(locLower))) return false;
      }

      if (dateFrom || dateTo) {
        const leadDate = toIstDateStr(l.createdAt || l.created);
        if (!leadDate) return false;
        if (dateFrom && leadDate < dateFrom) return false;
        if (dateTo && leadDate > dateTo) return false;
      }

      if (assignedFrom || assignedTo) {
        if (!l.assignedAt) return false;
        const assignedDate = toIstDateStr(l.assignedAt);
        if (!assignedDate) return false;
        if (assignedFrom && assignedDate < assignedFrom) return false;
        if (assignedTo && assignedDate > assignedTo) return false;
      }

      if (search) {
        const haystack = [
          l.name,
          l.company,
          l.category,
          l.email,
          l.phone,
          l.owner,
          l.city,
          l.state,
          l.campaignName,
          l.operationalCompany,
        ]
          .map((v) => String(v || '').toLowerCase())
          .join(' ');
        if (!haystack.includes(search)) return false;
      }

      return true;
    });

    const total = filtered.length;
    if (idsOnly) {
      return NextResponse.json(
        { ids: filtered.map((l: any) => l.id), total },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const page = Math.min(Math.max(1, Number.isFinite(pageRaw) ? pageRaw : 1), totalPages);
    const start = (page - 1) * pageSize;
    const items = filtered.slice(start, start + pageSize);

    const open = filtered.filter((l: any) => !CLOSED_STATUSES.has(String(l.status || ''))).length;
    const contacted = filtered.filter(
      (l: any) => l.status && l.status !== 'New' && l.status !== 'Pending'
    ).length;
    const won = filtered.filter((l: any) => ['Won', 'Converted'].includes(String(l.status || ''))).length;
    const highPriority = filtered.filter(
      (l: any) => !CLOSED_STATUSES.has(String(l.status || '')) && l.priority === 'High'
    ).length;
    const assigned = filtered.filter((l: any) => Boolean(l.owner && String(l.owner).trim())).length;
    const unassigned = total - assigned;

    return NextResponse.json(
      {
        items,
        total,
        page,
        pageSize,
        totalPages,
        summary: { total, open, contacted, won, highPriority, assigned, unassigned },
        facets,
      },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Failed to load leads' },
      { status: 500 }
    );
  }
}
