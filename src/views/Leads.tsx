'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import {
  ArrowLeft,
  Mail,
  Phone,
  MapPin,
  UserCheck,
  Pencil,
  Trash2,
  Download,
  LayoutList,
  KanbanSquare,
  Plus,
  Eye,
  Upload,
  FileSpreadsheet,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import { useStore } from '@/lib/store';
import { useCall } from '@/components/CallContext';
import { FIELDS, STAGES, SOURCES, PRIORITIES } from '@/lib/fields';
import { isLeadOwnedByUser } from '@/lib/rbac';
import {
  parseCsvRecords,
  matrixToRecords,
  CRM_LEAD_MAPPING_FIELDS,
  autoDetectColumnMapping,
  mapRowWithMapping,
  validateLeadCandidate,
  LeadDuplicateIndex,
  buildFailedReportCsv,
  getLeadCategory,
  type ColumnMapping,
} from '@/lib/leadImport';
import {
  formatIstDateTime,
  formatTalkDuration,
  getConnectedTalkSeconds,
} from '@/lib/callAnalytics';
import {
  Card,
  CardHead,
  PageHeader,
  CrudTable,
  Badge,
  Avatar,
  Button,
  Segmented,
  inr,
  fmtDate,
  FormModal,
  ConfirmModal,
  Modal,
  Empty,
  downloadCSV,
  Stat,
  cn,
  inputCls,
} from '@/components/kit';

const STAGE_COLOR: Record<string, string> = {
  New: '#1D4ED8',
  Assigned: '#3B82F6',
  Attempted: '#E7A23A',
  Contacted: '#0EA5E9',
  Interested: '#0EA5E9',
  'Follow-up Scheduled': '#EC4899',
  Qualified: '#14B8A6',
  Converted: '#26A879',
  'Not Interested': '#64748B',
  'Do Not Call': '#E15B63',
  Won: '#26A879',
  Lost: '#64748B',
};

const todayIso = new Date().toISOString().slice(0, 10);
const LDEF = { status: 'New', priority: 'Medium', source: 'Website', value: 0, created: todayIso };

export function checkDuplicateLead(newLead: any, allLeads: any[], currentId?: string) {
  const normPhone = (p: string) => (p || '').replace(/\D/g, '').slice(-10);
  const cleanEmail = (e: string) => (e || '').trim().toLowerCase();

  const newP = normPhone(newLead.phone);
  const newE = cleanEmail(newLead.email);

  return (allLeads || []).find((l: any) => {
    if (currentId && l.id === currentId) return false;
    if (newP && newP.length >= 7 && normPhone(l.phone) === newP) return true;
    if (newE && newE.length > 3 && cleanEmail(l.email) === newE) return true;
    return false;
  });
}

export function Kanban({ items = [], stages = [], field, onMove, render, colors = {}, testid }: any) {
  const [over, setOver] = useState<string | null>(null);

  return (
    <div className="flex gap-3 overflow-x-auto pb-4 thin-scroll" data-testid={testid}>
      {stages.map((st: string) => {
        const list = items.filter((i: any) => i[field] === st);
        return (
          <div
            key={st}
            data-testid={`${testid}-col-${st.toLowerCase().replace(/\s/g, '-')}`}
            onDragOver={(e) => {
              e.preventDefault();
              setOver(st);
            }}
            onDragLeave={() => setOver(null)}
            onDrop={(e) => {
              e.preventDefault();
              setOver(null);
              const id = e.dataTransfer.getData('id');
              if (id) onMove(id, st);
            }}
            className={cn(
              'w-72 shrink-0 rounded-xl bg-slate-100/70 p-2.5 transition-colors',
              over === st && 'bg-brand-soft ring-2 ring-brand'
            )}
          >
            <div className="flex items-center gap-2 px-1.5 py-1 mb-2">
              <span className="w-2 h-2 rounded-full" style={{ background: colors[st] || '#94A3B8' }} />
              <span className="text-sm font-semibold text-[#1C2433]">{st}</span>
              <span className="text-xs text-slate-400 ml-auto tabular-nums">{list.length}</span>
            </div>
            <div className="space-y-2 min-h-[80px]">
              {list.length === 0 ? (
                <div className="border border-dashed border-slate-200 rounded-lg p-3 text-center text-xs text-slate-400">
                  Drop cards here
                </div>
              ) : (
                list.map((it: any) => (
                  <div
                    key={it.id}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData('id', it.id)}
                    className="cursor-grab active:cursor-grabbing"
                  >
                    {render(it)}
                  </div>
                ))
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

export function convertLead(store: any, lead: any) {
  store.add('customers', {
    name: lead.name,
    company: lead.company,
    email: lead.email,
    phone: lead.phone,
    city: lead.city,
    segment: Number(lead.value) > 200000 ? 'Enterprise' : 'SMB',
    status: 'Active',
    ltv: lead.value,
    since: new Date().toISOString().slice(0, 10),
    owner: lead.owner,
    lastContact: new Date().toISOString().slice(0, 10),
    leadId: lead.id,
  });
  store.update('leads', lead.id, { status: 'Converted' });
  store.log(lead.owner || 'You', 'converted lead to customer', lead.company, 'lead');
  store.notify('Lead converted', `${lead.name} (${lead.company}) is now an active customer`, 'lead');
  toast.success('Lead converted to customer', { description: `${lead.company} added to Customers` });
}

export function LeadsView() {
  const store = useStore();
  const call = useCall();
  const { state } = store;
  const router = useRouter();
  const searchParams = useSearchParams();
  const [view, setView] = useState('List');

  // Server-side filtered & paginated leads state (persisted in URL query params)
  const [leadPage, setLeadPage] = useState<number>(() => Math.max(1, Number(searchParams.get('page') || 1)));
  const [leadPageSize, setLeadPageSize] = useState<number>(() => {
    const raw = Number(searchParams.get('pageSize') || 50);
    return [25, 50, 100, 200].includes(raw) ? raw : 50;
  });
  const [leadSearch, setLeadSearch] = useState<string>(() => searchParams.get('search') || '');
  const [leadFilters, setLeadFilters] = useState<Record<string, string>>(() => ({
    operationalCompany:
      searchParams.get('company') ||
      (store.workspace && store.workspace !== 'ALL' ? store.workspace : ''),
    campaignName: searchParams.get('campaign') || '',
    city: searchParams.get('location') || '',
    category: searchParams.get('category') || '',
    status: searchParams.get('status') || '',
    source: searchParams.get('source') || '',
    priority: searchParams.get('priority') || '',
    owner: searchParams.get('owner') || '',
    assignedState: searchParams.get('assignedState') || '',
  }));
  const prevWorkspaceRef = React.useRef(store.workspace);
  useEffect(() => {
    if (prevWorkspaceRef.current !== store.workspace) {
      prevWorkspaceRef.current = store.workspace;
      const nextComp = store.workspace && store.workspace !== 'ALL' ? store.workspace : '';
      setLeadFilters((f) => ({ ...f, operationalCompany: nextComp }));
      setLeadPage(1);
    }
  }, [store.workspace]);
  const [dateFrom, setDateFrom] = useState<string>(() => searchParams.get('dateFrom') || '');
  const [dateTo, setDateTo] = useState<string>(() => searchParams.get('dateTo') || '');
  const [assignedFrom, setAssignedFrom] = useState<string>(() => searchParams.get('assignedFrom') || '');
  const [assignedTo, setAssignedTo] = useState<string>(() => searchParams.get('assignedTo') || '');
  const [junkFilter, setJunkFilter] = useState<string>(() => searchParams.get('junkFilter') || '');
  const [serverItems, setServerItems] = useState<any[] | null>(null);
  const [serverTotal, setServerTotal] = useState<number>(0);
  const [serverTotalPages, setServerTotalPages] = useState<number>(1);
  const [serverSummary, setServerSummary] = useState<{
    total: number;
    open: number;
    contacted: number;
    won: number;
    highPriority: number;
    assigned: number;
    unassigned: number;
  } | null>(null);
  const [serverFacets, setServerFacets] = useState<any>(null);
  const [leadsLoading, setLeadsLoading] = useState<boolean>(true);
  const [reloadTick, setReloadTick] = useState<number>(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const [owner, setOwner] = useState('');
  const [adding, setAdding] = useState(false);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [csvText, setCsvText] = useState('');
  const [parsedRows, setParsedRows] = useState<Record<string, any>[]>([]);
  const [bulkFileName, setBulkFileName] = useState('');
  const [bulkHeaders, setBulkHeaders] = useState<string[]>([]);
  const [columnMapping, setColumnMapping] = useState<ColumnMapping>({});
  const [bulkError, setBulkError] = useState('');
  const [bulkOwner, setBulkOwner] = useState('');
  const [bulkCategory, setBulkCategory] = useState('');
  const [duplicateMode, setDuplicateMode] = useState<'skip' | 'update_blank'>('skip');
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState(0);
  const [importBatchStatus, setImportBatchStatus] = useState('');
  const [failedBatchPayloads, setFailedBatchPayloads] = useState<Array<{ rowNumber: number; lead: any }>>([]);
  const [importReport, setImportReport] = useState<{
    total: number;
    imported: number;
    updated: number;
    duplicates: number;
    crmDuplicates: number;
    fileDuplicates: number;
    invalid: number;
    needsReview?: number;
    failed: number;
    totalInDb?: number;
    failedRows: Array<{ rowNumber: number; status: string; reason: string; lead: any }>;
  } | null>(null);

  const runBulkImportBatches = async (
    payloadItems: Array<{ rowNumber: number; lead: any }>,
    totalRowCount: number,
    isRetry = false
  ) => {
    setImporting(true);
    setImportProgress(5);
    setImportBatchStatus(isRetry ? 'Retrying failed batches…' : 'Preparing batches…');
    setBulkError('');

    const BATCH_SIZE = 100;
    const totalBatches = Math.ceil(payloadItems.length / BATCH_SIZE);
    let totalImported = isRetry ? importReport?.imported || 0 : 0;
    let totalUpdated = isRetry ? importReport?.updated || 0 : 0;
    let totalCrmDups = isRetry ? importReport?.crmDuplicates || 0 : 0;
    let totalFileDups = isRetry ? importReport?.fileDuplicates || 0 : 0;
    let totalInvalid = isRetry ? importReport?.invalid || 0 : 0;
    let totalNeedsReview = isRetry ? importReport?.needsReview || 0 : 0;
    let totalFailed = 0;
    let lastTotalInDb: number | undefined = importReport?.totalInDb;
    const allFailedRows: Array<{ rowNumber: number; status: string; reason: string; lead: any }> = isRetry
      ? (importReport?.failedRows || []).filter((r) => r.status !== 'Batch Failed')
      : [];
    const nextFailedPayloads: Array<{ rowNumber: number; lead: any }> = [];

    try {
      for (let b = 0; b < totalBatches; b++) {
        const start = b * BATCH_SIZE;
        const slice = payloadItems.slice(start, start + BATCH_SIZE);
        setImportBatchStatus(
          `Uploading batch ${b + 1} of ${totalBatches} (${start + slice.length}/${payloadItems.length} rows)…`
        );
        setImportProgress(Math.round(((b + 0.5) / totalBatches) * 95));

        let batchSucceeded = false;
        let lastBatchErr: any = null;
        for (let attempt = 1; attempt <= 3 && !batchSucceeded; attempt++) {
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 45000);
          try {
            const res = await fetch('/api/crm/leads/bulk', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: ctrl.signal,
              body: JSON.stringify({
                rows: slice,
                defaultOwner: isCaller ? currentUser : bulkOwner,
                defaultCategory: bulkCategory,
                defaultOperationalCompany:
                  bulkCategory === 'BrainNeti' || bulkCategory === 'StartAppGuru'
                    ? bulkCategory
                    : store.workspace && store.workspace !== 'ALL'
                      ? store.workspace
                      : '',
                duplicateMode,
              }),
            });
            clearTimeout(timer);
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
              throw new Error(data?.error || `Batch ${b + 1} failed (${res.status})`);
            }
            totalImported += data.imported || 0;
            totalUpdated += data.updated || 0;
            totalCrmDups += data.crmDuplicates || 0;
            totalFileDups += data.fileDuplicates || 0;
            totalInvalid += data.invalid || 0;
            totalNeedsReview += data.needsReview || 0;
            if (typeof data.totalInDb === 'number') lastTotalInDb = data.totalInDb;
            if (Array.isArray(data.failedRows)) allFailedRows.push(...data.failedRows);
            batchSucceeded = true;
          } catch (err: any) {
            clearTimeout(timer);
            lastBatchErr = err;
            if (attempt < 3) await new Promise((r) => setTimeout(r, attempt === 1 ? 500 : 1500));
          }
        }
        if (!batchSucceeded) {
          totalFailed += slice.length;
          nextFailedPayloads.push(...slice);
          for (const item of slice) {
            allFailedRows.push({
              rowNumber: item.rowNumber,
              status: 'Batch Failed',
              reason: lastBatchErr?.message || 'Network/server batch failure',
              lead: item.lead,
            });
          }
        }
      }

      setImportProgress(100);
      setImportBatchStatus('Finalizing…');
      setFailedBatchPayloads(nextFailedPayloads);
      await store.refresh();
      setReloadTick((t) => t + 1);

      setImportReport({
        total: totalRowCount,
        imported: totalImported,
        updated: totalUpdated,
        duplicates: totalCrmDups + totalFileDups,
        crmDuplicates: totalCrmDups,
        fileDuplicates: totalFileDups,
        invalid: totalInvalid,
        needsReview: totalNeedsReview,
        failed: totalFailed,
        totalInDb: lastTotalInDb,
        failedRows: allFailedRows,
      });

      if (totalFailed > 0) {
        toast.warning(`Imported ${totalImported} lead(s), ${totalFailed} failed in batch`, {
          description: 'Click "Retry Failed Batches" to safely resume without duplicating imported leads.',
        });
      } else {
        toast.success(`Imported ${totalImported} lead(s)`, {
          description: `${totalCrmDups + totalFileDups} duplicate · ${totalInvalid} invalid · 0 failed`,
        });
      }
    } catch (err: any) {
      const msg = err?.message || 'Bulk import failed';
      setBulkError(msg);
      toast.error(msg);
    } finally {
      setImporting(false);
      setImportBatchStatus('');
    }
  };

  const isCaller = state.session?.role === 'Caller';
  const isAdminOrDev = state.session?.role === 'Admin' || state.session?.role === 'Developer';
  const currentUser = state.session?.name;

  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [assignTargetOwner, setAssignTargetOwner] = useState('Caller 1');
  const [assignConfirmOpen, setAssignConfirmOpen] = useState(false);
  const [mobileLeadLimit, setMobileLeadLimit] = useState(25);
  const [assigning, setAssigning] = useState(false);

  // Safe Bulk Delete & Trash / Recovery state
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteProgress, setDeleteProgress] = useState<{ done: number; total: number } | null>(null);
  const [deleteReport, setDeleteReport] = useState<{ processed: number; skipped: number } | null>(null);
  const [rowDeleteTarget, setRowDeleteTarget] = useState<any | null>(null);
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashItems, setTrashItems] = useState<any[]>([]);
  const [trashLoading, setTrashLoading] = useState(false);
  const [selectedTrashIds, setSelectedTrashIds] = useState<string[]>([]);
  const [trashPermConfirmOpen, setTrashPermConfirmOpen] = useState(false);
  const [trashProcessing, setTrashProcessing] = useState(false);

  // Category / Quantity / Multi-caller Allocation state
  const [allocOpen, setAllocOpen] = useState(false);
  const [allocCategory, setAllocCategory] = useState('ALL');
  const [allocCategories, setAllocCategories] = useState<string[]>([]);
  const [allocSource, setAllocSource] = useState('ALL');
  const [allocStage, setAllocStage] = useState('ALL');
  const [allocIncludeAssigned, setAllocIncludeAssigned] = useState(false);
  const [allocUseSelected, setAllocUseSelected] = useState(false);
  const [allocMode, setAllocMode] = useState<'quantity' | 'equal' | 'custom'>('quantity');
  const [allocSingleCaller, setAllocSingleCaller] = useState('Caller 1');
  const [allocQuantity, setAllocQuantity] = useState<number>(8);
  const [allocEqualCallers, setAllocEqualCallers] = useState<string[]>(['Caller 1', 'Caller 2', 'Caller 3']);
  const [allocCustomCounts, setAllocCustomCounts] = useState<Record<string, number>>({
    'Caller 1': 0,
    'Caller 2': 0,
    'Caller 3': 0,
  });
  const [allocCompanyMatrix, setAllocCompanyMatrix] = useState<Record<string, Record<string, number>>>({});
  const [allocProgress, setAllocProgress] = useState(0);
  const [allocBatchStatus, setAllocBatchStatus] = useState('');

  const callerOptions = useMemo<string[]>(() => {
    const empNames: string[] = (state.employees || [])
      .filter((e: any) => e.role === 'Caller' || String(e?.email || '').toLowerCase().startsWith('caller'))
      .map((e: any) => String(e?.name || '').trim())
      .filter(Boolean);
    return Array.from(
      new Set<string>(empNames.length ? empNames : ['Caller 1', 'Caller 2', 'Caller 3'])
    );
  }, [state.employees]);

  const allLeads = state.leads || [];

  const categoryOptions = useMemo(() => {
    const counts: Record<string, { total: number; unassigned: number; assigned: number }> = {};
    for (const l of allLeads) {
      const cat = getLeadCategory(l);
      if (!counts[cat]) counts[cat] = { total: 0, unassigned: 0, assigned: 0 };
      counts[cat].total++;
      if (l.owner) counts[cat].assigned++;
      else counts[cat].unassigned++;
    }
    return Object.entries(counts).sort((a, b) => b[1].total - a[1].total);
  }, [allLeads]);

  const allocCategoryLeads = useMemo(() => {
    const basePool =
      allocUseSelected && selectedLeadIds.length > 0
        ? allLeads.filter((l: any) => selectedLeadIds.includes(l.id))
        : allLeads;
    return basePool.filter((l: any) => {
      const cat = getLeadCategory(l);
      if (allocCategories.length > 0) {
        if (!allocCategories.includes(cat)) return false;
      } else if (allocCategory !== 'ALL' && cat !== allocCategory) {
        return false;
      }
      if (allocSource !== 'ALL' && (l.source || 'Website') !== allocSource) return false;
      if (allocStage !== 'ALL' && l.status !== allocStage) return false;
      return true;
    });
  }, [allLeads, allocUseSelected, selectedLeadIds, allocCategory, allocCategories, allocSource, allocStage]);

  const allocEligibleLeads = useMemo(
    () =>
      allocIncludeAssigned
        ? allocCategoryLeads
        : allocCategoryLeads.filter((l: any) => !l.owner),
    [allocCategoryLeads, allocIncludeAssigned]
  );

  const allocAlreadyAssignedCount = useMemo(
    () => allocCategoryLeads.filter((l: any) => Boolean(l.owner)).length,
    [allocCategoryLeads]
  );

  const allocAvailableUnassignedCount = useMemo(
    () => allocCategoryLeads.filter((l: any) => !l.owner).length,
    [allocCategoryLeads]
  );

  const allocPlan = useMemo(() => {
    const groups: Array<{ owner: string; leadIds: string[] }> = [];
    const companyOverflowErrors: string[] = [];
    const perCompanyPreview: Array<{ company: string; counts: Record<string, number>; eligible: number }> = [];

    if (allocMode === 'quantity') {
      const count = Math.max(0, Math.min(allocQuantity || 0, allocEligibleLeads.length));
      if (count > 0) {
        groups.push({
          owner: allocSingleCaller,
          leadIds: allocEligibleLeads.slice(0, count).map((l: any) => l.id),
        });
      }
    } else if (allocMode === 'equal') {
      const callers = allocEqualCallers.filter(Boolean);
      const totalToAllocate = Math.max(0, Math.min(allocQuantity || allocEligibleLeads.length, allocEligibleLeads.length));
      if (callers.length > 0 && totalToAllocate > 0) {
        const pool = allocEligibleLeads.slice(0, totalToAllocate);
        const buckets: Record<string, string[]> = {};
        callers.forEach((c) => (buckets[c] = []));
        pool.forEach((l: any, idx: number) => {
          const c = callers[idx % callers.length];
          buckets[c].push(l.id);
        });
        for (const c of callers) {
          if (buckets[c].length > 0) groups.push({ owner: c, leadIds: buckets[c] });
        }
      }
    } else if (allocCategories.length > 0) {
      const byOwner: Record<string, string[]> = {};
      for (const comp of allocCategories) {
        const compPool = allocEligibleLeads.filter((l: any) => getLeadCategory(l) === comp);
        const rowCounts = allocCompanyMatrix[comp] || {};
        let compRequested = 0;
        let cursor = 0;
        const assignedCounts: Record<string, number> = {};
        for (const c of ['Caller 1', 'Caller 2', 'Caller 3']) {
          const n = Math.max(0, Number(rowCounts[c] || 0));
          compRequested += n;
          if (n > 0 && cursor < compPool.length) {
            const slice = compPool.slice(cursor, cursor + n).map((l: any) => l.id);
            if (slice.length > 0) {
              if (!byOwner[c]) byOwner[c] = [];
              byOwner[c].push(...slice);
              assignedCounts[c] = slice.length;
            }
            cursor += slice.length;
          }
        }
        if (compRequested > compPool.length) {
          companyOverflowErrors.push(`${comp}: requested ${compRequested} exceeds ${compPool.length} eligible`);
        }
        if (compRequested > 0) {
          perCompanyPreview.push({ company: comp, counts: assignedCounts, eligible: compPool.length });
        }
      }
      for (const [owner, leadIds] of Object.entries(byOwner)) {
        if (leadIds.length > 0) groups.push({ owner, leadIds });
      }
    } else {
      let cursor = 0;
      for (const c of Object.keys(allocCustomCounts)) {
        const n = Math.max(0, Number(allocCustomCounts[c] || 0));
        if (n > 0 && cursor < allocEligibleLeads.length) {
          const slice = allocEligibleLeads.slice(cursor, cursor + n).map((l: any) => l.id);
          if (slice.length > 0) groups.push({ owner: c, leadIds: slice });
          cursor += slice.length;
        }
      }
    }
    const totalAllocated = groups.reduce((s, g) => s + g.leadIds.length, 0);
    const customRequested =
      allocMode === 'custom'
        ? allocCategories.length > 0
          ? allocCategories.reduce(
              (sum, comp) =>
                sum +
                Object.values(allocCompanyMatrix[comp] || {}).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0),
              0
            )
          : Object.values(allocCustomCounts).reduce((s, v) => s + Math.max(0, Number(v || 0)), 0)
        : totalAllocated;
    const allocatedIds = new Set(groups.flatMap((g) => g.leadIds));
    const reassignCount = allocEligibleLeads.filter((l: any) => allocatedIds.has(l.id) && Boolean(l.owner)).length;
    return { groups, totalAllocated, customRequested, reassignCount, companyOverflowErrors, perCompanyPreview };
  }, [allocMode, allocQuantity, allocSingleCaller, allocEqualCallers, allocCustomCounts, allocCategories, allocCompanyMatrix, allocEligibleLeads]);

  // Caller rule: view ONLY leads explicitly assigned to the logged-in caller (never unassigned)
  const leads = isCaller
    ? allLeads.filter((l: any) => isLeadOwnedByUser(l, state.session, state.employees || []))
    : allLeads;

  const bulkPreview = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const crmIndex = new LeadDuplicateIndex(allLeads);
    const batchIndex = new LeadDuplicateIndex([]);
    const entries = parsedRows.map((rawRow, idx) => {
      const lead = mapRowWithMapping(rawRow, columnMapping, {
        defaultOwner: isCaller ? currentUser : bulkOwner,
        isCaller,
        todayIso: today,
      });
      if (bulkCategory) {
        lead.company = lead.company && lead.company !== 'Direct Lead' ? lead.company : bulkCategory;
        (lead as any).category = bulkCategory;
      }
      const check = validateLeadCandidate(lead, crmIndex, batchIndex);
      if (check.status === 'ready') batchIndex.add(lead);
      return {
        rowNumber: idx + 1,
        lead,
        status: check.status,
        dupSource: check.dupSource,
        reason: check.reason || '',
      };
    });
    return {
      entries,
      readyCount: entries.filter((e) => e.status === 'ready').length,
      duplicateCount: entries.filter((e) => e.status === 'duplicate').length,
      crmDupCount: entries.filter((e) => e.status === 'duplicate' && e.dupSource === 'crm').length,
      fileDupCount: entries.filter((e) => e.status === 'duplicate' && e.dupSource === 'file').length,
      needsReviewCount: entries.filter((e) => e.status === 'needs_review').length,
      invalidCount: entries.filter((e) => e.status === 'invalid').length,
    };
  }, [parsedRows, columnMapping, isCaller, currentUser, bulkOwner, bulkCategory, allLeads]);

  const closedStatuses = ['Won', 'Lost', 'Converted', 'Not Interested', 'Do Not Call'];
  const open = leads.filter((l: any) => !closedStatuses.includes(l.status));
  const wonThisMonth = leads.filter((l: any) => ['Won', 'Converted'].includes(l.status)).length;
  const highPriority = open.filter((l: any) => l.priority === 'High').length;
  const contactedCount = leads.filter((l: any) => l.status && l.status !== 'New' && l.status !== 'Pending').length;

  const fetchServerLeads = useCallback(async () => {
    if (fetchAbortRef.current) fetchAbortRef.current.abort();
    const ctrl = new AbortController();
    fetchAbortRef.current = ctrl;
    setLeadsLoading(true);
    try {
      const qs = new URLSearchParams();
      qs.set('page', String(leadPage));
      qs.set('pageSize', String(leadPageSize));
      if (leadSearch.trim()) qs.set('search', leadSearch.trim());
      if (leadFilters.operationalCompany && !isCaller) qs.set('company', leadFilters.operationalCompany);
      if (leadFilters.campaignName) qs.set('campaign', leadFilters.campaignName);
      if (leadFilters.city) qs.set('location', leadFilters.city);
      if (leadFilters.category) qs.set('category', leadFilters.category);
      if (leadFilters.status) qs.set('status', leadFilters.status);
      if (leadFilters.source) qs.set('source', leadFilters.source);
      if (leadFilters.priority) qs.set('priority', leadFilters.priority);
      if (leadFilters.owner) qs.set('owner', leadFilters.owner);
      if (leadFilters.assignedState) qs.set('assignedState', leadFilters.assignedState);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (assignedFrom) qs.set('assignedFrom', assignedFrom);
      if (assignedTo) qs.set('assignedTo', assignedTo);
      if (junkFilter) qs.set('junkFilter', junkFilter);

      const res = await fetch(`/api/crm/leads?${qs.toString()}`, {
        signal: ctrl.signal,
        cache: 'no-store',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setServerItems(Array.isArray(data.items) ? data.items : []);
      setServerTotal(Number(data.total ?? 0));
      setServerTotalPages(Number(data.totalPages ?? 1));
      if (data.summary) setServerSummary(data.summary);
      if (data.facets) setServerFacets(data.facets);
    } catch (err: any) {
      if (err?.name !== 'AbortError') {
        toast.error('Failed to load filtered leads');
      }
    } finally {
      if (!ctrl.signal.aborted) setLeadsLoading(false);
    }
  }, [leadPage, leadPageSize, leadSearch, leadFilters, dateFrom, dateTo, assignedFrom, assignedTo, junkFilter, reloadTick]);

  const selectAllFilteredFromServer = async () => {
    try {
      const qs = new URLSearchParams();
      if (leadSearch.trim()) qs.set('search', leadSearch.trim());
      if (leadFilters.operationalCompany && !isCaller) qs.set('company', leadFilters.operationalCompany);
      if (leadFilters.campaignName) qs.set('campaign', leadFilters.campaignName);
      if (leadFilters.city) qs.set('location', leadFilters.city);
      if (leadFilters.category) qs.set('category', leadFilters.category);
      if (leadFilters.status) qs.set('status', leadFilters.status);
      if (leadFilters.source) qs.set('source', leadFilters.source);
      if (leadFilters.priority) qs.set('priority', leadFilters.priority);
      if (leadFilters.owner) qs.set('owner', leadFilters.owner);
      if (leadFilters.assignedState) qs.set('assignedState', leadFilters.assignedState);
      if (dateFrom) qs.set('dateFrom', dateFrom);
      if (dateTo) qs.set('dateTo', dateTo);
      if (assignedFrom) qs.set('assignedFrom', assignedFrom);
      if (assignedTo) qs.set('assignedTo', assignedTo);
      if (junkFilter) qs.set('junkFilter', junkFilter);
      qs.set('idsOnly', 'true');
      const res = await fetch(`/api/crm/leads?${qs.toString()}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to select matching leads');
      const ids = Array.isArray(data.ids) ? data.ids : [];
      setSelectedLeadIds(ids);
      toast.success(`Selected all ${ids.length.toLocaleString('en-IN')} matching lead(s)`);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to select matching leads');
    }
  };

  const loadTrashLeads = async () => {
    setTrashLoading(true);
    try {
      const res = await fetch('/api/crm/leads?includeDeleted=only&page=1&pageSize=200', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error || 'Failed to load Trash');
      setTrashItems(Array.isArray(data.items) ? data.items : []);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load Trash');
    } finally {
      setTrashLoading(false);
    }
  };

  useEffect(() => {
    fetchServerLeads();
  }, [fetchServerLeads, allLeads.length]);

  useEffect(() => {
    const qs = new URLSearchParams();
    if (leadPage > 1) qs.set('page', String(leadPage));
    if (leadPageSize !== 50) qs.set('pageSize', String(leadPageSize));
    if (leadSearch.trim()) qs.set('search', leadSearch.trim());
    if (leadFilters.operationalCompany) qs.set('company', leadFilters.operationalCompany);
    if (leadFilters.campaignName) qs.set('campaign', leadFilters.campaignName);
    if (leadFilters.city) qs.set('location', leadFilters.city);
    if (leadFilters.category) qs.set('category', leadFilters.category);
    if (leadFilters.status) qs.set('status', leadFilters.status);
    if (leadFilters.source) qs.set('source', leadFilters.source);
    if (leadFilters.priority) qs.set('priority', leadFilters.priority);
    if (leadFilters.owner) qs.set('owner', leadFilters.owner);
    if (leadFilters.assignedState) qs.set('assignedState', leadFilters.assignedState);
    if (dateFrom) qs.set('dateFrom', dateFrom);
    if (dateTo) qs.set('dateTo', dateTo);
    if (assignedFrom) qs.set('assignedFrom', assignedFrom);
    if (assignedTo) qs.set('assignedTo', assignedTo);
    if (junkFilter) qs.set('junkFilter', junkFilter);
    const queryStr = qs.toString();
    const nextUrl = queryStr ? `/app/leads?${queryStr}` : '/app/leads';
    if (typeof window !== 'undefined') {
      window.sessionStorage.setItem('aetherx_leads_return_url', nextUrl);
      const currentUrl = window.location.pathname + window.location.search;
      if (nextUrl !== currentUrl) {
        router.replace(nextUrl, { scroll: false });
      }
    }
  }, [leadPage, leadPageSize, leadSearch, leadFilters, dateFrom, dateTo, assignedFrom, assignedTo, junkFilter]);

  // Restore saved scroll position when returning to the Leads list after items render
  useEffect(() => {
    if (typeof window === 'undefined' || leadsLoading || serverItems === null) return;
    const savedY = window.sessionStorage.getItem('aetherx_leads_scroll_y');
    if (savedY !== null) {
      window.sessionStorage.removeItem('aetherx_leads_scroll_y');
      const y = Number(savedY);
      if (Number.isFinite(y) && y > 0) {
        requestAnimationFrame(() => window.scrollTo({ top: y, behavior: 'auto' }));
      }
    }
  }, [leadsLoading, serverItems]);

  const openLeadDetail = useCallback(
    (leadId: string) => {
      if (typeof window !== 'undefined') {
        const returnUrl = window.location.pathname + window.location.search;
        window.sessionStorage.setItem('aetherx_leads_return_url', returnUrl);
        window.sessionStorage.setItem('aetherx_leads_scroll_y', String(window.scrollY || 0));
      }
      router.push(`/app/leads/${leadId}`);
    },
    [router]
  );

  const hasAnyLeadFilter = Boolean(
    leadSearch.trim() || Object.values(leadFilters).some(Boolean) || dateFrom || dateTo || assignedFrom || assignedTo || junkFilter
  );

  const clearAllLeadFilters = () => {
    setLeadSearch('');
    setLeadFilters({
      operationalCompany: '',
      campaignName: '',
      city: '',
      category: '',
      status: '',
      source: '',
      priority: '',
      owner: '',
      assignedState: '',
    });
    setDateFrom('');
    setDateTo('');
    setAssignedFrom('');
    setAssignedTo('');
    setJunkFilter('');
    setLeadPage(1);
  };

  const cols = [
    {
      key: 'name',
      label: 'Lead / Contact',
      render: (l: any) => {
        const rawName = String(l.name || '').trim();
        const isCompanyAsName =
          !rawName ||
          rawName === '?' ||
          rawName.toLowerCase() === 'brainneti' ||
          rawName.toLowerCase() === 'brain neti' ||
          rawName.toLowerCase() === 'startappguru';
        const displayName = isCompanyAsName ? '' : rawName;
        const businessName = l.operationalCompany || l.company || 'Direct Lead';
        return (
          <div className="flex items-center gap-2.5 w-[220px] max-w-[220px] overflow-hidden">
            <Avatar name={displayName} size={30} />
            <div className="min-w-0 flex-1 overflow-hidden">
              <div className="flex items-center gap-1.5 min-w-0">
                {displayName ? (
                  <p className="font-medium text-[#1C2433] truncate">{displayName}</p>
                ) : (
                  <p className="text-xs italic text-[#778196] truncate">Name not provided</p>
                )}
                {(l.dnc || l.status === 'Do Not Call') && (
                  <span className="text-[10px] bg-red-100 text-red-700 px-1.5 py-0.5 rounded font-semibold shrink-0">DNC</span>
                )}
              </div>
              <p className="text-[11px] text-[#778196] truncate">{businessName}</p>
            </div>
          </div>
        );
      },
    },
    {
      key: 'company',
      label: 'Company',
      render: (l: any) => (
        <span className="text-xs font-medium text-[#1C2433]">
          {l.operationalCompany || l.company || 'Direct Lead'}
        </span>
      ),
    },
    {
      key: 'phone',
      label: 'Phone',
      render: (l: any) => <span className="tabular-nums text-xs text-[#1C2433]">{l.phone || '—'}</span>,
    },
    {
      key: 'email',
      label: 'Email',
      render: (l: any) => (
        <span className="text-xs text-[#5B6478] truncate block max-w-[170px]" title={l.email || ''}>
          {l.email || '—'}
        </span>
      ),
    },
    {
      key: 'location',
      label: 'Location',
      render: (l: any) => {
        const loc = [l.city, l.state, l.country].filter((v) => v && String(v).trim()).join(', ');
        return <span className="text-xs text-[#5B6478]">{loc || '—'}</span>;
      },
    },
    {
      key: 'campaignName',
      label: 'Campaign',
      render: (l: any) => <span className="text-xs text-[#5B6478]">{l.campaignName || '—'}</span>,
    },
    {
      key: 'owner',
      label: 'Assigned Caller',
      render: (l: any) => (
        <span className={l.owner ? 'text-xs font-medium text-[#1C2433]' : 'text-xs text-[#778196]'}>
          {l.owner || 'Unassigned'}
        </span>
      ),
    },
    {
      key: 'assignedAt',
      label: 'Assigned At (IST)',
      render: (l: any) => (
        <span className="text-xs text-[#5B6478] tabular-nums whitespace-nowrap">
          {l.assignedAt ? formatIstDateTime(l.assignedAt) : '—'}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'Stage',
      render: (l: any) => (
        <span
          className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium"
          style={{
            backgroundColor: `${STAGE_COLOR[l.status] || '#64748B'}15`,
            color: STAGE_COLOR[l.status] || '#64748B',
          }}
        >
          {l.status}
        </span>
      ),
    },
    { key: 'priority', label: 'Priority', render: (l: any) => <Badge>{l.priority}</Badge> },
    {
      key: 'callCount',
      label: 'Calls',
      render: (l: any) => {
        const lPhone = String(l.phone || '').replace(/\D/g, '').slice(-10);
        const count = (state.calls || []).filter((c: any) => {
          if (c.leadId && c.leadId === l.id) return true;
          const cPhone = String(c.phone || '').replace(/\D/g, '').slice(-10);
          if (lPhone && cPhone && lPhone === cPhone) return true;
          return c.contact && c.contact === l.name;
        }).length;
        return <span className="tabular-nums text-xs font-semibold text-[#1C2433]">{count}</span>;
      },
    },
    {
      key: 'lastActivity',
      label: 'Last Activity',
      render: (l: any) => (
        <span className="text-xs text-[#5B6478] tabular-nums">
          {fmtDate(l.lastUpdatedAt || l.lastCalled || l.created)}
        </span>
      ),
    },
    {
      key: 'nextFollowUp',
      label: 'Next Follow-up',
      render: (l: any) => (
        <span className="text-xs text-[#5B6478] tabular-nums">
          {l.nextFollowUp ? fmtDate(l.nextFollowUp) : '—'}
        </span>
      ),
    },
  ];

  const handleAddLead = (v: any) => {
    const dup = checkDuplicateLead(v, allLeads);
    if (dup) {
      toast.warning('Possible duplicate lead', {
        description: `Phone or email already associated with ${dup.name} (${dup.company}). Flagged for review.`,
      });
    }
    const leadOwner = isCaller ? (currentUser || v.owner) : v.owner;
    store.add('leads', {
      ...LDEF,
      ...v,
      owner: leadOwner,
      assignmentHistory: leadOwner
        ? [{ from: 'Unassigned', to: leadOwner, at: new Date().toISOString(), by: currentUser || 'Admin' }]
        : [],
    });
    toast.success('Lead created');
    setAdding(false);
  };

  return (
    <div>
      <PageHeader
        title="Leads"
        subtitle="Capture, qualify and convert every enquiry in one pipeline."
        actions={
          <>
            <Segmented
              testid="leads-view"
              options={[
                {
                  value: 'List',
                  label: (
                    <span className="flex items-center gap-1">
                      <LayoutList className="w-3.5 h-3.5" />
                      List
                    </span>
                  ),
                },
                {
                  value: 'Pipeline',
                  label: (
                    <span className="flex items-center gap-1">
                      <KanbanSquare className="w-3.5 h-3.5" />
                      Pipeline
                    </span>
                  ),
                },
              ]}
              value={view}
              onChange={setView}
            />
            {isAdminOrDev && (
              <Button
                variant="secondary"
                onClick={() => {
                  setAllocUseSelected(selectedLeadIds.length > 0);
                  setAllocOpen(true);
                }}
                data-testid="leads-bulk-allocate-btn"
              >
                <UserCheck className="w-4 h-4" />
                Bulk Allocate
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => setBulkOpen(true)}
              data-testid="leads-bulk-import-btn"
            >
              <Upload className="w-4 h-4" />
              Bulk Import
            </Button>
            {isAdminOrDev && (
              <Button
                variant="secondary"
                onClick={() => {
                  setTrashOpen(true);
                  loadTrashLeads();
                }}
                data-testid="leads-trash-btn"
              >
                <Trash2 className="w-4 h-4" />
                Trash{typeof state.deletedLeadsCount === 'number' && state.deletedLeadsCount > 0 ? ` (${state.deletedLeadsCount})` : ''}
              </Button>
            )}
            <Button
              variant="secondary"
              onClick={() => downloadCSV('leads', leads)}
              data-testid="leads-export-btn"
            >
              <Download className="w-4 h-4" />
              Export
            </Button>
          </>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-4 stagger">
        <Stat label="Open leads" value={serverSummary ? serverSummary.open : open.length} hint={hasAnyLeadFilter ? `${serverTotal} matching` : undefined} />
        <Stat label="Contacted leads" value={serverSummary ? serverSummary.contacted : contactedCount} hint="progressed beyond New" />
        <Stat label="Won this month" value={serverSummary ? serverSummary.won : wonThisMonth} hint="deals won" />
        <Stat label="High priority" value={serverSummary ? serverSummary.highPriority : highPriority} hint="need attention" />
      </div>

      {view === 'List' ? (
        <>
          {/* Desktop Table View */}
          <div className="hidden sm:block">
            <CrudTable
              testid="leads"
              collection="leads"
              entity="Lead"
              addLabel="Add lead"
              rows={serverItems ?? []}
              serverMode
              loading={leadsLoading}
              totalCount={serverTotal}
              totalPages={serverTotalPages}
              currentPage={leadPage}
              pageSize={leadPageSize}
              pageSizeOptions={[25, 50, 100, 200]}
              onPageChange={(nextPage: number) => setLeadPage(nextPage)}
              onPageSizeChange={(nextSize: number) => {
                setLeadPageSize(nextSize);
                setLeadPage(1);
              }}
              searchValue={leadSearch}
              onSearchChange={(val: string) => {
                setLeadSearch(val);
                setLeadPage(1);
              }}
              filterValues={leadFilters}
              onFilterChange={(key: string, val: string) => {
                setLeadFilters((prev) => ({ ...prev, [key]: val }));
                setLeadPage(1);
              }}
              hasActiveFilters={hasAnyLeadFilter}
              onClearFilters={clearAllLeadFilters}
              extraFilters={
                <div className="flex flex-wrap items-center gap-1.5">
                  <input
                    type="date"
                    aria-label="Created from date"
                    data-testid="leads-filter-dateFrom"
                    className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                    value={dateFrom}
                    onChange={(e) => {
                      setDateFrom(e.target.value);
                      setLeadPage(1);
                    }}
                  />
                  <span className="text-[11px] text-[#778196]">to</span>
                  <input
                    type="date"
                    aria-label="Created to date"
                    data-testid="leads-filter-dateTo"
                    className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                    value={dateTo}
                    onChange={(e) => {
                      setDateTo(e.target.value);
                      setLeadPage(1);
                    }}
                  />
                  {isAdminOrDev && (
                    <>
                      <span className="text-[11px] text-[#778196] ml-1">Assigned:</span>
                      <input
                        type="date"
                        aria-label="Assigned from date"
                        data-testid="leads-filter-assignedFrom"
                        className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                        value={assignedFrom}
                        onChange={(e) => {
                          setAssignedFrom(e.target.value);
                          setLeadPage(1);
                        }}
                      />
                      <span className="text-[11px] text-[#778196]">to</span>
                      <input
                        type="date"
                        aria-label="Assigned to date"
                        data-testid="leads-filter-assignedTo"
                        className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                        value={assignedTo}
                        onChange={(e) => {
                          setAssignedTo(e.target.value);
                          setLeadPage(1);
                        }}
                      />
                      <select
                        aria-label="Filter junk or incomplete leads"
                        data-testid="leads-filter-junk"
                        className="h-9 rounded-xl neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                        value={junkFilter}
                        onChange={(e) => {
                          setJunkFilter(e.target.value);
                          setLeadPage(1);
                        }}
                      >
                      <option value="">All Lead Quality</option>
                      <option value="any_junk">Junk / Needs Cleanup</option>
                      <option value="missing_name">Missing Contact Name</option>
                      <option value="missing_phone">Missing Phone Number</option>
                      <option value="invalid_phone">Invalid Phone Number</option>
                      <option value="duplicate">Duplicate Phone / Email</option>
                      <option value="incomplete">Incomplete Info</option>
                    </select>
                    </>
                  )}
                </div>
              }
              columns={cols}
              fields={FIELDS.leads(state)}
              defaults={LDEF}
              searchKeys={['name', 'company', 'email', 'phone', 'owner']}
              onRowClick={(l: any) => openLeadDetail(l.id)}
              canDelete={isAdminOrDev}
              rowActions={(l: any) =>
                l.phone && !(l.dnc || l.status === 'Do Not Call') ? (
                  <button
                    type="button"
                    onClick={() =>
                      call.startCall({
                        phone: l.phone,
                        contactName: l.name,
                        company: l.company,
                        leadId: l.id,
                      })
                    }
                    className="p-1.5 rounded-lg text-[#26A879] hover:bg-[#26A879]/10 mr-1 transition-colors"
                    title={`Call ${l.name}`}
                  >
                    <Phone className="w-3.5 h-3.5" />
                  </button>
                ) : null
              }
              filters={[
                {
                  key: 'operationalCompany',
                  label: 'company',
                  options: serverFacets?.companies || ['BrainNeti', 'StartAppGuru', 'Needs Review'],
                },
                {
                  key: 'campaignName',
                  label: 'campaigns',
                  options:
                    serverFacets?.campaigns ||
                    Array.from(
                      new Set([
                        ...(state.campaigns || []).map((c: any) => c.name).filter(Boolean),
                        ...leads.map((l: any) => l.campaignName).filter(Boolean),
                      ])
                    ),
                },
                {
                  key: 'city',
                  label: 'locations',
                  options:
                    serverFacets?.locations ||
                    Array.from(new Set(leads.map((l: any) => l.city || l.state).filter(Boolean))),
                },
                {
                  key: 'category',
                  label: 'categories',
                  options:
                    serverFacets?.categories ||
                    Array.from(new Set(leads.map((l: any) => getLeadCategory(l)).filter(Boolean))),
                },
                { key: 'status', label: 'stages', options: STAGES },
                { key: 'source', label: 'sources', options: SOURCES },
                { key: 'priority', label: 'priorities', options: PRIORITIES },
                {
                  key: 'assignedState',
                  label: 'assignment',
                  options: [
                    { value: 'assigned', label: 'Assigned Only' },
                    { value: 'unassigned', label: 'Unassigned Only' },
                  ],
                },
                {
                  key: 'owner',
                  label: 'owners',
                  options:
                    serverFacets?.owners ||
                    Array.from(
                      new Set([
                        'Unassigned',
                        ...callerOptions,
                        ...leads.map((l: any) => l.owner).filter(Boolean),
                      ])
                    ),
                },
              ]}
              selectable={isAdminOrDev}
              selectedIds={selectedLeadIds}
              onSelectionChange={setSelectedLeadIds}
              onSelectAllFiltered={selectAllFilteredFromServer}
              selectionBar={
                isAdminOrDev ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Bulk assign caller"
                      data-testid="bulk-assign-owner-select"
                      className="h-8 rounded-lg neu-inset px-2.5 text-xs text-[#1C2433] outline-none"
                      value={assignTargetOwner}
                      onChange={(e) => setAssignTargetOwner(e.target.value)}
                    >
                      {callerOptions.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                      <option value="">Unassign (Clear owner)</option>
                    </select>
                    <Button
                      size="sm"
                      onClick={() => setAssignConfirmOpen(true)}
                      data-testid="bulk-assign-open-btn"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      Bulk Assign
                    </Button>
                    {(['BrainNeti', 'StartAppGuru'] as const).map((comp) => (
                      <Button
                        key={comp}
                        size="sm"
                        variant="secondary"
                        data-testid={`bulk-map-${comp.toLowerCase()}`}
                        onClick={async () => {
                          const res = await fetch('/api/crm/leads/bulk-company', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ leadIds: selectedLeadIds, operationalCompany: comp }),
                          });
                          const d = await res.json().catch(() => ({}));
                          if (res.ok) {
                            toast.success(`Mapped ${d.updatedCount} lead(s) to ${comp}`);
                            setSelectedLeadIds([]);
                            await store.refresh();
                            setReloadTick((t) => t + 1);
                          } else {
                            toast.error(d.error || 'Company mapping failed');
                          }
                        }}
                      >
                        Map → {comp}
                      </Button>
                    ))}
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() => {
                        setDeleteReport(null);
                        setDeleteProgress(null);
                        setDeleteConfirmOpen(true);
                      }}
                      data-testid="bulk-delete-open-btn"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete Selected ({selectedLeadIds.length})
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setSelectedLeadIds([])}
                      data-testid="bulk-assign-clear-btn"
                    >
                      Clear
                    </Button>
                  </div>
                ) : null
              }
            />
          </div>

          {/* Mobile-Optimized Cards View */}
          <div className="sm:hidden space-y-3">
            <div className="flex justify-between items-center mb-2">
              <span className="text-sm font-semibold text-slate-700">
                {hasAnyLeadFilter ? `Filtered Leads (${serverTotal})` : `All Leads (${serverTotal || leads.length})`}
              </span>
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus className="w-3.5 h-3.5" />
                Add Lead
              </Button>
            </div>
            {(serverItems ?? []).length === 0 ? (
              <Card>
                <Empty
                  title={hasAnyLeadFilter ? 'No matching leads' : 'No leads yet'}
                  text={hasAnyLeadFilter ? 'Try clearing search or filters.' : 'Add your first lead to start building your pipeline.'}
                  action={
                    hasAnyLeadFilter ? (
                      <Button variant="secondary" onClick={clearAllLeadFilters}>
                        Clear filters
                      </Button>
                    ) : (
                      <Button onClick={() => setAdding(true)}>
                        <Plus className="w-4 h-4" />
                        Add lead
                      </Button>
                    )
                  }
                />
              </Card>
            ) : (
              <>
                {(serverItems ?? []).slice(0, mobileLeadLimit).map((l: any) => (
                <Card
                  key={l.id}
                  className="p-4 hover-lift cursor-pointer"
                  onClick={() => openLeadDetail(l.id)}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar name={l.name} size={36} />
                      <div className="min-w-0">
                        <p className="font-semibold text-sm truncate text-[#1C2433]">{l.name}</p>
                        <p className="text-xs text-[#778196] truncate">{l.company}</p>
                      </div>
                    </div>
                    <Badge>{l.priority}</Badge>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-3 pt-3 border-t border-slate-100 text-xs">
                    <div>
                      <span className="text-slate-400">Deal: </span>
                      <span className="font-semibold text-[#1C2433]">{inr(l.value)}</span>
                    </div>
                    <Badge>{l.status}</Badge>
                  </div>
                  <div className="flex items-center justify-between mt-2 pt-1 text-[11px] text-slate-400">
                    <span>{l.source}</span>
                    <span>Assigned: {l.owner || 'Unassigned'}</span>
                  </div>
                </Card>
                ))}
                {leads.length > mobileLeadLimit && (
                  <Button
                    variant="secondary"
                    className="w-full"
                    onClick={() => setMobileLeadLimit((n) => n + 25)}
                  >
                    Show more ({leads.length - mobileLeadLimit} remaining)
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex flex-wrap gap-2 mb-3 items-center">
            <select
              data-testid="pipeline-owner-filter"
              className={cn(inputCls, 'w-auto')}
              value={owner}
              onChange={(e) => setOwner(e.target.value)}
            >
              <option value="">All owners</option>
              {[...new Set(leads.map((l: any) => l.owner).filter(Boolean))].map((o: any) => (
                <option key={o}>{o}</option>
              ))}
            </select>
            <Button onClick={() => setAdding(true)} data-testid="pipeline-add-lead-btn">
              <Plus className="w-4 h-4" />
              Add lead
            </Button>
            <span className="text-xs text-[#778196] self-center hidden sm:inline">
              Drag cards between stages to update them.
            </span>
          </div>

          <Kanban
            testid="lead-pipeline"
            items={leads.filter((l: any) => !owner || l.owner === owner)}
            stages={STAGES}
            field="status"
            colors={STAGE_COLOR}
            onMove={(id: string, st: string) => {
              store.update('leads', id, { status: st });
              toast.success(`Moved to ${st}`);
            }}
            render={(l: any) => (
              <Card
                className="p-3 hover-lift cursor-pointer"
                data-testid={`pipeline-card-${l.id}`}
                onClick={() => openLeadDetail(l.id)}
              >
                <div className="flex justify-between gap-2">
                  <p className="text-sm font-medium truncate text-[#1C2433]">{l.company}</p>
                  <Badge>{l.priority}</Badge>
                </div>
                <p className="text-xs text-[#778196] mt-0.5">
                  {l.name} · {l.source}
                </p>
                <div className="flex items-center justify-between mt-3">
                  <span className="text-sm font-semibold tabular-nums text-[#1C2433]">{inr(l.value)}</span>
                  <Avatar name={l.owner || '?'} size={22} />
                </div>
              </Card>
            )}
          />
        </>
      )}

      <FormModal
        open={adding}
        onClose={() => setAdding(false)}
        title="New lead"
        fields={FIELDS.leads(state)}
        initial={LDEF}
        onSubmit={handleAddLead}
      />

      <Modal
        open={bulkOpen}
        onClose={() => {
          if (!importing) setBulkOpen(false);
        }}
        title="Bulk import leads (Excel / CSV)"
        description="Upload .xlsx, .xls, or .csv, map columns to CRM fields, preview validation, and import."
        testid="bulk-leads-modal"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl neu-surface text-xs">
            <div className="flex items-center gap-2 text-[#1C2433]">
              <FileSpreadsheet className="w-4 h-4 text-brand shrink-0" />
              <span>Supports StartAppGuru Export (.xlsx / .csv) & standard Lead CSV</span>
            </div>
            <button
              type="button"
              className="text-brand font-semibold hover:underline"
              onClick={() => {
                const sample =
                  'Email,Company Name,Is Registered,Status,Rejected Reason,Mobile Number,Tagline,Description,State,City,Founded Date,Team Size,Website Url,Logo,Keywords,Start Up Stage,Total Funding Raise,Current Funding Round,Seeking Amout,Upload Pitch Deck,Premium,Plan Expiry Date,Featured Expiry Date,Gst Number,Startup Id,Country Code,Login Type,Other Industry,Is Old User,Profile View,Pitch Deck View,Pitch Video View,Registration Completed At,Industry Name\n' +
                  'founder@example.com,Example Tech Pvt Ltd,Active,Approved,,9820011223,AI Automation Platform,Building SaaS tools,Maharashtra,Mumbai,2026-01-01,5,https://example.com,,AI SaaS,Early Traction,Below ₹10L,PRE_SEED,₹50L - ₹1Cr,,Inactive,,,,,91,mail,,,0,0,0,,AI\n';
                const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'startappguru-leads-template.csv';
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download Excel/CSV template
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-semibold text-[#778196] mb-1.5">Upload Excel (.xlsx/.xls) or CSV</span>
              <input
                type="file"
                accept=".xlsx,.xls,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                className="block w-full text-xs text-[#778196] file:mr-3 file:py-2 file:px-3 file:rounded-xl file:border-0 file:text-xs file:font-semibold file:bg-brand file:text-white hover:file:opacity-90 cursor-pointer"
                data-testid="bulk-leads-file-input"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setBulkError('');
                  setImportReport(null);
                  setBulkFileName(file.name);
                  const lower = file.name.toLowerCase();
                  try {
                    let rows: Record<string, any>[] = [];
                    if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
                      const XLSX = await import('xlsx');
                      const buf = await file.arrayBuffer();
                      const wb = XLSX.read(buf, { type: 'array' });
                      if (!wb.SheetNames.length) {
                        throw new Error('The uploaded Excel workbook contains no sheets.');
                      }
                      const firstSheet = wb.Sheets[wb.SheetNames[0]];
                      const matrix = XLSX.utils.sheet_to_json<any[]>(firstSheet, {
                        header: 1,
                        raw: false,
                        defval: '',
                      });
                      rows = matrixToRecords(matrix);
                      setCsvText(`[Excel file loaded: ${file.name} — ${rows.length} rows]`);
                    } else if (lower.endsWith('.csv')) {
                      const text = await file.text();
                      setCsvText(text);
                      rows = parseCsvRecords(text);
                    } else {
                      throw new Error('Unsupported file format. Please upload a .csv, .xlsx, or .xls file.');
                    }

                    if (rows.length === 0) {
                      throw new Error(`No data rows found in ${file.name}. Ensure the first row contains column headers.`);
                    }

                    const headers = Object.keys(rows[0] || {}).filter(Boolean);
                    setParsedRows(rows);
                    setBulkHeaders(headers);
                    const detected = autoDetectColumnMapping(headers);
                    let savedMapping: Record<string, string> | null = null;
                    try {
                      const rawSaved = localStorage.getItem(`aetherx_lead_mapping_${headers.join('|')}`);
                      if (rawSaved) savedMapping = JSON.parse(rawSaved);
                    } catch {}
                    setColumnMapping(savedMapping ? { ...detected, ...savedMapping } : detected);
                    toast.success(`Loaded ${rows.length} rows from ${file.name}`);
                  } catch (err: any) {
                    const msg = err?.message || 'Failed to parse uploaded file.';
                    setParsedRows([]);
                    setBulkHeaders([]);
                    setColumnMapping({});
                    setBulkError(msg);
                    toast.error(msg);
                  }
                }}
              />
            </label>

            {!isCaller && (
              <label className="block">
                <span className="block text-xs font-semibold text-[#778196] mb-1.5">Assign imported leads to</span>
                <select
                  className={inputCls}
                  value={bulkOwner}
                  onChange={(e) => setBulkOwner(e.target.value)}
                  data-testid="bulk-leads-owner-select"
                >
                  <option value="">Unassigned (or from file)</option>
                  {(state.employees || []).map((emp: any) => (
                    <option key={emp.id || emp.name} value={emp.name}>
                      {emp.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="block text-xs font-semibold text-[#778196] mb-1.5">Company / Category</span>
              <select
                className={inputCls}
                value={bulkCategory}
                onChange={(e) => setBulkCategory(e.target.value)}
                data-testid="bulk-leads-category-select"
              >
                <option value="">Keep from file</option>
                <option value="BrainNeti">BrainNeti</option>
                <option value="StartAppGuru">StartAppGuru</option>
                {categoryOptions
                  .map(([cat]) => cat)
                  .filter((cat) => !['BrainNeti', 'Brainneti', 'StartAppGuru'].includes(cat))
                  .slice(0, 15)
                  .map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-xs font-semibold text-[#778196] mb-1.5">Duplicate Handling</span>
              <select
                className={inputCls}
                value={duplicateMode}
                onChange={(e) => setDuplicateMode(e.target.value as 'skip' | 'update_blank')}
                data-testid="bulk-leads-dup-mode"
              >
                <option value="skip">Skip duplicates (Recommended)</option>
                <option value="update_blank">Fill blank fields on CRM matches</option>
              </select>
            </label>
          </div>

          <label className="block">
            <span className="block text-xs font-semibold text-[#778196] mb-1.5">
              Or paste CSV text {parsedRows.length > 0 && `(${parsedRows.length} rows detected${bulkFileName ? ` from ${bulkFileName}` : ''})`}
            </span>
            <textarea
              className={`${inputCls} h-24 py-2 font-mono text-xs`}
              placeholder="Paste StartAppGuru CSV export or standard CSV rows here…"
              value={csvText}
              onChange={(e) => {
                const val = e.target.value;
                setCsvText(val);
                setBulkError('');
                setImportReport(null);
                if (!val.startsWith('[Excel file loaded:')) {
                  const rows = parseCsvRecords(val);
                  setParsedRows(rows);
                  const headers = rows[0] ? Object.keys(rows[0]).filter(Boolean) : [];
                  setBulkHeaders(headers);
                  setColumnMapping(autoDetectColumnMapping(headers));
                }
              }}
              data-testid="bulk-leads-textarea"
            />
          </label>

          {bulkError && (
            <div className="p-3 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 text-xs text-[#E15B63]" data-testid="bulk-leads-error">
              {bulkError}
            </div>
          )}

          {bulkHeaders.length > 0 && parsedRows.length > 0 && (
            <div className="space-y-3 p-3 rounded-xl neu-surface">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#1C2433]">Column Mapping (auto-detected)</p>
                <div className="flex flex-wrap gap-1.5 text-[11px]">
                  <Badge tone="success">Ready: {bulkPreview.readyCount}</Badge>
                  <Badge tone="warning">
                    Duplicate: {bulkPreview.duplicateCount} ({bulkPreview.crmDupCount} CRM · {bulkPreview.fileDupCount} File)
                  </Badge>
                  {bulkPreview.needsReviewCount > 0 && (
                    <Badge tone="warning">Missing Phone: {bulkPreview.needsReviewCount}</Badge>
                  )}
                  <Badge tone="danger">Invalid: {bulkPreview.invalidCount}</Badge>
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {CRM_LEAD_MAPPING_FIELDS.slice(0, 6).map((field) => {
                  const mappedHeader = columnMapping[field.key] || '';
                  const sampleVal = mappedHeader ? String(parsedRows[0]?.[mappedHeader] ?? '').trim() : '';
                  return (
                    <label key={field.key} className="block">
                      <span className="block text-[10px] font-semibold text-[#778196] mb-1">
                        {field.label} {field.required ? '*' : ''}
                      </span>
                      <select
                        className="w-full h-8 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                        value={mappedHeader}
                        onChange={(e) => {
                          const next = { ...columnMapping, [field.key]: e.target.value };
                          setColumnMapping(next);
                          try {
                            if (bulkHeaders.length > 0) {
                              localStorage.setItem(`aetherx_lead_mapping_${bulkHeaders.join('|')}`, JSON.stringify(next));
                            }
                          } catch {}
                        }}
                      >
                        <option value="">-- Auto / None --</option>
                        {bulkHeaders.map((h) => (
                          <option key={h} value={h}>
                            {h}
                          </option>
                        ))}
                      </select>
                      {sampleVal && (
                        <span className="block text-[10px] text-[#778196] truncate mt-0.5">
                          Sample: {sampleVal}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>

              <div className="max-h-44 overflow-auto rounded-lg border border-[#E1E5ED] bg-white/70">
                <table className="w-full text-[11px] text-left">
                  <thead className="bg-[#EEF1F6] text-[#778196] sticky top-0">
                    <tr>
                      <th className="px-2 py-1.5">#</th>
                      <th className="px-2 py-1.5">Name</th>
                      <th className="px-2 py-1.5">Phone</th>
                      <th className="px-2 py-1.5">Category</th>
                      <th className="px-2 py-1.5">Status / Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E1E5ED]">
                    {bulkPreview.entries.slice(0, 15).map((item) => (
                      <tr key={item.rowNumber}>
                        <td className="px-2 py-1 text-[#778196]">{item.rowNumber}</td>
                        <td className="px-2 py-1 font-medium text-[#1C2433] truncate max-w-[110px]">{item.lead.name || '—'}</td>
                        <td className="px-2 py-1 tabular-nums text-[#1C2433]">{item.lead.phone || '—'}</td>
                        <td className="px-2 py-1 text-[#778196] truncate max-w-[90px]">{getLeadCategory(item.lead)}</td>
                        <td className="px-2 py-1">
                          <span
                            className={
                              item.status === 'ready'
                                ? 'text-[#26A879] font-semibold'
                                : item.status === 'duplicate' || item.status === 'needs_review'
                                ? 'text-[#E7A23A] font-semibold'
                                : 'text-[#E15B63] font-semibold'
                            }
                            title={item.reason}
                          >
                            {item.status === 'ready'
                              ? 'Ready'
                              : item.status === 'needs_review'
                              ? 'Missing Phone (Needs Review)'
                              : item.status === 'duplicate'
                              ? `Dup (${item.dupSource === 'file' ? 'File' : 'CRM'})`
                              : item.reason || 'Invalid'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {bulkPreview.entries.length > 15 && (
                  <p className="text-[10px] text-[#778196] px-2 py-1 bg-[#EEF1F6]/60">
                    Showing first 15 of {bulkPreview.entries.length} rows
                  </p>
                )}
              </div>
            </div>
          )}

          {importing && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-[11px] text-[#778196]">
                <span>{importBatchStatus || 'Importing leads to CRM database…'}</span>
                <span>{importProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#E1E5ED] overflow-hidden">
                <div
                  className="h-full bg-brand transition-all duration-300"
                  style={{ width: `${importProgress}%` }}
                />
              </div>
            </div>
          )}

          {importReport && (
            <div
              className={cn(
                'p-3.5 rounded-xl border space-y-2.5 text-xs',
                importReport.failed > 0
                  ? 'bg-[#E7A23A]/10 border-[#E7A23A]/30'
                  : 'bg-[#26A879]/10 border-[#26A879]/30'
              )}
              data-testid="bulk-leads-report"
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <div className="p-2 rounded-lg bg-white/80 border border-[#E1E5ED]">
                  <p className="text-[10px] uppercase text-[#778196]">Detected</p>
                  <p className="font-bold text-[#1C2433] tabular-nums">{importReport.total}</p>
                </div>
                <div className="p-2 rounded-lg bg-white/80 border border-[#E1E5ED]">
                  <p className="text-[10px] uppercase text-[#778196]">Imported</p>
                  <p className="font-bold text-[#26A879] tabular-nums">{importReport.imported}</p>
                </div>
                <div className="p-2 rounded-lg bg-white/80 border border-[#E1E5ED]">
                  <p className="text-[10px] uppercase text-[#778196]">Duplicates (CRM/File)</p>
                  <p className="font-bold text-[#E7A23A] tabular-nums">
                    {importReport.duplicates} ({importReport.crmDuplicates}/{importReport.fileDuplicates})
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-white/80 border border-[#E1E5ED]">
                  <p className="text-[10px] uppercase text-[#778196]">Rejected / Failed</p>
                  <p className="font-bold text-[#E15B63] tabular-nums">
                    {importReport.invalid} / {importReport.failed}
                  </p>
                </div>
              </div>
              <p className="text-[11px] text-[#5B6478]">
                Missing Phone (Needs Review): <strong>{importReport.needsReview || 0}</strong>
                {importReport.updated > 0 ? ` · Updated: ${importReport.updated}` : ''}
                {importReport.totalInDb !== undefined ? ` · Active Leads in CRM: ${importReport.totalInDb}` : ''}
              </p>
              <div className="flex flex-wrap items-center gap-3">
                {failedBatchPayloads.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={importing}
                    onClick={() => runBulkImportBatches(failedBatchPayloads, importReport.total, true)}
                    data-testid="bulk-leads-retry-btn"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Retry Failed Batches ({failedBatchPayloads.length} rows)
                  </Button>
                )}
                {importReport.failedRows.length > 0 && (
                  <button
                    type="button"
                    className="inline-flex items-center gap-1.5 text-brand font-semibold hover:underline"
                    onClick={() => {
                      const csv = buildFailedReportCsv(importReport.failedRows);
                      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url;
                      a.download = `bulk-lead-skipped-report-${todayIso}.csv`;
                      a.click();
                      URL.revokeObjectURL(url);
                    }}
                  >
                    <Download className="w-3.5 h-3.5" />
                    Download Failed / Skipped Report ({importReport.failedRows.length} rows)
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <Button
              variant="secondary"
              disabled={importing}
              onClick={() => {
                setBulkOpen(false);
                setBulkError('');
              }}
            >
              {importReport ? 'Close' : 'Cancel'}
            </Button>
            <Button
              loading={importing}
              disabled={importing || (parsedRows.length === 0 && !csvText.trim())}
              data-testid="bulk-leads-submit-btn"
              onClick={async () => {
                if (importing) return;
                const rowsToImport =
                  parsedRows.length > 0 ? parsedRows : parseCsvRecords(csvText);
                if (rowsToImport.length === 0) {
                  setBulkError('No valid rows detected in file or text.');
                  toast.error('No valid rows detected in file or text');
                  return;
                }
                const allMapped = rowsToImport.map((rawRow, idx) => {
                  const lead = mapRowWithMapping(rawRow, columnMapping, {
                    defaultOwner: isCaller ? currentUser : bulkOwner,
                    isCaller,
                    todayIso,
                  });
                  if (bulkCategory) {
                    lead.company = lead.company && lead.company !== 'Direct Lead' ? lead.company : bulkCategory;
                    (lead as any).category = bulkCategory;
                  }
                  return { rowNumber: idx + 1, lead };
                });
                await runBulkImportBatches(allMapped, rowsToImport.length, false);
              }}
            >
              <Upload className="w-4 h-4" />
              Import {bulkPreview.readyCount + bulkPreview.needsReviewCount > 0 ? `${bulkPreview.readyCount + bulkPreview.needsReviewCount} Eligible ` : ''}Leads
            </Button>
          </div>
        </div>
      </Modal>

      {/* Safe Bulk Delete Confirmation Modal */}
      <Modal
        open={deleteConfirmOpen}
        onClose={() => {
          if (!deleting) setDeleteConfirmOpen(false);
        }}
        title="Are you sure you want to delete these leads?"
        description="Selected leads will be moved to Trash and removed from active CRM lists and dashboards."
        testid="bulk-delete-confirm-modal"
      >
        <div className="space-y-4">
          {(() => {
            const selectedSet = new Set(selectedLeadIds);
            const matched = [...(serverItems || []), ...allLeads].filter((l: any) => selectedSet.has(l.id));
            const uniqueMatched = Array.from(new Map(matched.map((l: any) => [l.id, l])).values());
            const companies = Array.from(
              new Set(uniqueMatched.map((l: any) => l.operationalCompany || l.company || 'Direct Lead').filter(Boolean))
            );
            return (
              <>
                <div className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2 text-xs text-[#1C2433]">
                  <div className="flex items-center gap-2 font-semibold text-[#bf3f47]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedLeadIds.length.toLocaleString('en-IN')} lead(s) will be removed from active CRM lists
                    </span>
                  </div>
                  <p className="text-[#5B6478]">
                    Call logs, recordings, notes, and follow-up history will remain preserved. You can restore deleted leads from Trash anytime.
                  </p>
                  {companies.length > 0 && (
                    <p className="text-[#1C2433]">
                      <span className="font-semibold">Company / Category:</span> {companies.slice(0, 5).join(', ')}
                      {companies.length > 5 ? ` (+${companies.length - 5} more)` : ''}
                    </p>
                  )}
                </div>

                {uniqueMatched.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#778196]">
                      Selected Records Preview
                    </p>
                    <div className="max-h-36 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
                      {uniqueMatched.slice(0, 6).map((l: any) => (
                        <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <span className="font-medium text-[#1C2433] truncate">
                            {l.name && String(l.name).trim() ? l.name : 'Name not provided'}
                          </span>
                          <span className="text-[#778196] shrink-0">
                            {l.operationalCompany || l.company || 'Direct Lead'} · {l.phone || 'No phone'}
                          </span>
                        </div>
                      ))}
                      {selectedLeadIds.length > 6 && (
                        <div className="px-3 py-1.5 text-[11px] text-[#778196] bg-[#F4F6FA]">
                          …and {(selectedLeadIds.length - 6).toLocaleString('en-IN')} more lead(s)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {deleteProgress && (
                  <div className="space-y-1.5" data-testid="bulk-delete-progress">
                    <div className="flex justify-between text-xs font-medium text-[#1C2433]">
                      <span>Moving leads to Trash…</span>
                      <span className="tabular-nums">
                        {deleteProgress.done.toLocaleString('en-IN')} / {deleteProgress.total.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E1E5ED] overflow-hidden">
                      <div
                        className="h-full bg-[#E15B63] transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.round((deleteProgress.done / Math.max(1, deleteProgress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {deleteReport && (
                  <div
                    className="p-3 rounded-xl bg-[#26A879]/10 border border-[#26A879]/30 text-xs text-[#1d855f]"
                    data-testid="bulk-delete-report"
                  >
                    Moved <strong>{deleteReport.processed.toLocaleString('en-IN')}</strong> lead(s) to Trash
                    {deleteReport.skipped > 0 ? ` (${deleteReport.skipped} skipped)` : ''}.
                  </div>
                )}
              </>
            );
          })()}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E5ED]">
            <Button variant="secondary" disabled={deleting} onClick={() => setDeleteConfirmOpen(false)}>
              {deleteReport ? 'Close' : 'Cancel'}
            </Button>
            {!deleteReport && (
              <Button
                variant="danger"
                loading={deleting}
                disabled={deleting || selectedLeadIds.length === 0}
                data-testid="bulk-delete-confirm-btn"
                onClick={async () => {
                  setDeleting(true);
                  const total = selectedLeadIds.length;
                  setDeleteProgress({ done: 0, total });
                  try {
                    const BATCH_SIZE = 500;
                    let totalProcessed = 0;
                    let totalSkipped = 0;
                    for (let b = 0; b < total; b += BATCH_SIZE) {
                      const slice = selectedLeadIds.slice(b, b + BATCH_SIZE);
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: slice, mode: 'soft' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Bulk delete failed');
                      totalProcessed += Number(data.processed || 0);
                      totalSkipped += Number(data.skipped || 0);
                      setDeleteProgress({ done: Math.min(total, b + slice.length), total });
                    }
                    setDeleteReport({ processed: totalProcessed, skipped: totalSkipped });
                    setSelectedLeadIds([]);
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                    toast.success(`Moved ${totalProcessed.toLocaleString('en-IN')} lead(s) to Trash`);
                  } catch (err: any) {
                    toast.error(err?.message || 'Bulk delete failed');
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                <Trash2 className="w-4 h-4" />
                Delete {selectedLeadIds.length.toLocaleString('en-IN')} Lead(s)
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Single Row Soft-Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(rowDeleteTarget)}
        onClose={() => setRowDeleteTarget(null)}
        title="Are you sure you want to delete this lead?"
        text={`"${rowDeleteTarget?.name || rowDeleteTarget?.company || 'Selected lead'}" (${rowDeleteTarget?.operationalCompany || rowDeleteTarget?.company || 'Direct Lead'}) will be moved to Trash and removed from active CRM lists. Call logs, recordings, and notes will be preserved.`}
        onConfirm={async () => {
          if (!rowDeleteTarget) return;
          const id = rowDeleteTarget.id;
          setRowDeleteTarget(null);
          const res = await fetch(`/api/crm/leads/${id}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            setSelectedLeadIds((ids) => ids.filter((x) => x !== id));
            await store.refresh();
            setReloadTick((t) => t + 1);
            toast.success('Lead moved to Trash');
          } else {
            toast.error(data?.error || 'Failed to delete lead');
          }
        }}
      />

      {/* Deleted Leads / Trash & Recovery Modal (Admin & Developer) */}
      <Modal
        open={trashOpen}
        onClose={() => {
          if (!trashProcessing) setTrashOpen(false);
        }}
        title="Deleted Leads · Trash & Recovery"
        description="Restore deleted leads with all original details and call history, or permanently remove them."
        wide
        testid="leads-trash-modal"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#778196]">
              {trashItems.length} deleted lead(s) in Trash · {selectedTrashIds.length} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {trashItems.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setSelectedTrashIds(
                      selectedTrashIds.length === trashItems.length ? [] : trashItems.map((t: any) => t.id)
                    )
                  }
                  data-testid="trash-select-all-btn"
                >
                  {selectedTrashIds.length === trashItems.length ? 'Deselect All' : 'Select All'}
                </Button>
              )}
              <Button
                size="sm"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-restore-selected-btn"
                onClick={async () => {
                  setTrashProcessing(true);
                  try {
                    const res = await fetch('/api/crm/leads/bulk-delete', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'restore' }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data?.error || 'Restore failed');
                    toast.success(`Restored ${data.processed || 0} lead(s)`);
                    setSelectedTrashIds([]);
                    await loadTrashLeads();
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                  } catch (err: any) {
                    toast.error(err?.message || 'Restore failed');
                  } finally {
                    setTrashProcessing(false);
                  }
                }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Selected ({selectedTrashIds.length})
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-perm-delete-open-btn"
                onClick={() => setTrashPermConfirmOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Permanently Delete ({selectedTrashIds.length})
              </Button>
            </div>
          </div>

          {trashLoading ? (
            <div className="py-10 text-center text-xs text-[#778196]">Loading deleted leads…</div>
          ) : trashItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#778196] rounded-xl bg-[#F4F6FA] border border-[#E1E5ED]">
              Trash is empty. Deleted leads appear here for safe recovery.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
              {trashItems.map((t: any) => {
                const checked = selectedTrashIds.includes(t.id);
                return (
                  <div key={t.id} className="px-3.5 py-2.5 flex items-center gap-3 hover:bg-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedTrashIds((prev) =>
                          checked ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      data-testid={`trash-checkbox-${t.id}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#1C2433] truncate">
                        {t.name && String(t.name).trim() ? t.name : 'Name not provided'}
                      </p>
                      <p className="text-[11px] text-[#778196] truncate">
                        {t.operationalCompany || t.company || 'Direct Lead'} · {t.phone || 'No phone'} · Deleted by{' '}
                        {t.deletedBy || 'Admin'} ({t.deletedAt ? formatIstDateTime(t.deletedAt) : '—'})
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={trashProcessing}
                      data-testid={`trash-restore-${t.id}`}
                      onClick={async () => {
                        setTrashProcessing(true);
                        try {
                          const res = await fetch('/api/crm/leads/bulk-delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ leadIds: [t.id], mode: 'restore' }),
                          });
                          if (!res.ok) throw new Error('Restore failed');
                          toast.success('Lead restored');
                          setSelectedTrashIds((prev) => prev.filter((x) => x !== t.id));
                          await loadTrashLeads();
                          await store.refresh();
                          setReloadTick((tTick) => tTick + 1);
                        } catch {
                          toast.error('Failed to restore lead');
                        } finally {
                          setTrashProcessing(false);
                        }
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          {trashPermConfirmOpen && (
            <div
              className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2.5 text-xs"
              data-testid="trash-perm-confirm-box"
            >
              <p className="font-semibold text-[#bf3f47]">
                Permanently delete {selectedTrashIds.length} lead(s) from Trash?
              </p>
              <p className="text-[#5B6478]">
                This cannot be undone. Historical call logs, recordings, and notes will remain intact in PostgreSQL.
              </p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setTrashPermConfirmOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={trashProcessing}
                  data-testid="trash-perm-delete-confirm-btn"
                  onClick={async () => {
                    setTrashProcessing(true);
                    try {
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'permanent' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Permanent delete failed');
                      toast.success(`Permanently deleted ${data.processed || 0} lead(s)`);
                      setSelectedTrashIds([]);
                      setTrashPermConfirmOpen(false);
                      await loadTrashLeads();
                      await store.refresh();
                    } catch (err: any) {
                      toast.error(err?.message || 'Permanent delete failed');
                    } finally {
                      setTrashProcessing(false);
                    }
                  }}
                >
                  Confirm Permanent Delete
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Bulk Lead Assignment Confirmation Modal */}
      <Modal
        open={assignConfirmOpen}
        onClose={() => {
          if (!assigning) setAssignConfirmOpen(false);
        }}
        title="Confirm bulk lead assignment"
        description={
          assignTargetOwner
            ? `Assign ${selectedLeadIds.length} selected lead(s) to ${assignTargetOwner}?`
            : `Unassign ${selectedLeadIds.length} selected lead(s) and clear their current owner?`
        }
        testid="bulk-assign-confirm-modal"
      >
        <div className="space-y-4">
          <div className="p-3 rounded-xl neu-surface text-xs text-[#778196] space-y-1">
            <p className="font-semibold text-[#1C2433]">
              Selected leads: {selectedLeadIds.length}
            </p>
            <p>
              Target assignee: <span className="font-semibold text-[#1C2433]">{assignTargetOwner || 'Unassigned'}</span>
            </p>
            <p>
              Existing lead notes, call history, and activity logs will be preserved, and this assignment change will be recorded in the audit history.
            </p>
          </div>
          <div className="flex justify-end gap-2">
            <Button
              variant="secondary"
              disabled={assigning}
              onClick={() => setAssignConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              loading={assigning}
              disabled={assigning || selectedLeadIds.length === 0}
              data-testid="bulk-assign-confirm-btn"
              onClick={async () => {
                if (assigning) return;
                setAssigning(true);
                try {
                  const BATCH_SIZE = 250;
                  let totalUpdated = 0;
                  for (let b = 0; b < selectedLeadIds.length; b += BATCH_SIZE) {
                    const slice = selectedLeadIds.slice(b, b + BATCH_SIZE);
                    const res = await fetch('/api/crm/leads/assign', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        leadIds: slice,
                        owner: assignTargetOwner,
                      }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) {
                      throw new Error(data?.error || `Assignment failed (${res.status})`);
                    }
                    totalUpdated += data.updatedCount || slice.length;
                  }
                  await store.refresh();
                  setSelectedLeadIds([]);
                  setAssignConfirmOpen(false);
                  toast.success(
                    assignTargetOwner
                      ? `Assigned ${totalUpdated} lead(s) to ${assignTargetOwner}`
                      : `Unassigned ${totalUpdated} lead(s)`
                  );
                } catch (err: any) {
                  toast.error(err?.message || 'Bulk assignment failed');
                } finally {
                  setAssigning(false);
                }
              }}
            >
              <UserCheck className="w-4 h-4" />
              Confirm Assignment
            </Button>
          </div>
        </div>
      </Modal>

      {/* Safe Bulk Delete Confirmation Modal */}
      <Modal
        open={deleteConfirmOpen}
        onClose={() => {
          if (!deleting) setDeleteConfirmOpen(false);
        }}
        title="Are you sure you want to delete these leads?"
        description="Selected leads will be moved to Trash and removed from active CRM lists and dashboards."
        testid="bulk-delete-confirm-modal"
      >
        <div className="space-y-4">
          {(() => {
            const selectedSet = new Set(selectedLeadIds);
            const matched = [...(serverItems || []), ...allLeads].filter((l: any) => selectedSet.has(l.id));
            const uniqueMatched = Array.from(new Map(matched.map((l: any) => [l.id, l])).values());
            const companies = Array.from(
              new Set(uniqueMatched.map((l: any) => l.operationalCompany || l.company || 'Direct Lead').filter(Boolean))
            );
            return (
              <>
                <div className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2 text-xs text-[#1C2433]">
                  <div className="flex items-center gap-2 font-semibold text-[#bf3f47]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedLeadIds.length.toLocaleString('en-IN')} lead(s) will be removed from active CRM lists
                    </span>
                  </div>
                  <p className="text-[#5B6478]">
                    Call logs, recordings, notes, and follow-up history will remain preserved. You can restore deleted leads from Trash anytime.
                  </p>
                  {companies.length > 0 && (
                    <p className="text-[#1C2433]">
                      <span className="font-semibold">Company / Category:</span> {companies.slice(0, 5).join(', ')}
                      {companies.length > 5 ? ` (+${companies.length - 5} more)` : ''}
                    </p>
                  )}
                </div>

                {uniqueMatched.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#778196]">
                      Selected Records Preview
                    </p>
                    <div className="max-h-36 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
                      {uniqueMatched.slice(0, 6).map((l: any) => (
                        <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <span className="font-medium text-[#1C2433] truncate">
                            {l.name && String(l.name).trim() ? l.name : 'Name not provided'}
                          </span>
                          <span className="text-[#778196] shrink-0">
                            {l.operationalCompany || l.company || 'Direct Lead'} · {l.phone || 'No phone'}
                          </span>
                        </div>
                      ))}
                      {selectedLeadIds.length > 6 && (
                        <div className="px-3 py-1.5 text-[11px] text-[#778196] bg-[#F4F6FA]">
                          …and {(selectedLeadIds.length - 6).toLocaleString('en-IN')} more lead(s)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {deleteProgress && (
                  <div className="space-y-1.5" data-testid="bulk-delete-progress">
                    <div className="flex justify-between text-xs font-medium text-[#1C2433]">
                      <span>Moving leads to Trash…</span>
                      <span className="tabular-nums">
                        {deleteProgress.done.toLocaleString('en-IN')} / {deleteProgress.total.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E1E5ED] overflow-hidden">
                      <div
                        className="h-full bg-[#E15B63] transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.round((deleteProgress.done / Math.max(1, deleteProgress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {deleteReport && (
                  <div
                    className="p-3 rounded-xl bg-[#26A879]/10 border border-[#26A879]/30 text-xs text-[#1d855f]"
                    data-testid="bulk-delete-report"
                  >
                    Moved <strong>{deleteReport.processed.toLocaleString('en-IN')}</strong> lead(s) to Trash
                    {deleteReport.skipped > 0 ? ` (${deleteReport.skipped} skipped)` : ''}.
                  </div>
                )}
              </>
            );
          })()}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E5ED]">
            <Button variant="secondary" disabled={deleting} onClick={() => setDeleteConfirmOpen(false)}>
              {deleteReport ? 'Close' : 'Cancel'}
            </Button>
            {!deleteReport && (
              <Button
                variant="danger"
                loading={deleting}
                disabled={deleting || selectedLeadIds.length === 0}
                data-testid="bulk-delete-confirm-btn"
                onClick={async () => {
                  setDeleting(true);
                  const total = selectedLeadIds.length;
                  setDeleteProgress({ done: 0, total });
                  try {
                    const BATCH_SIZE = 500;
                    let totalProcessed = 0;
                    let totalSkipped = 0;
                    for (let b = 0; b < total; b += BATCH_SIZE) {
                      const slice = selectedLeadIds.slice(b, b + BATCH_SIZE);
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: slice, mode: 'soft' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Bulk delete failed');
                      totalProcessed += Number(data.processed || 0);
                      totalSkipped += Number(data.skipped || 0);
                      setDeleteProgress({ done: Math.min(total, b + slice.length), total });
                    }
                    setDeleteReport({ processed: totalProcessed, skipped: totalSkipped });
                    setSelectedLeadIds([]);
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                    toast.success(`Moved ${totalProcessed.toLocaleString('en-IN')} lead(s) to Trash`);
                  } catch (err: any) {
                    toast.error(err?.message || 'Bulk delete failed');
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                <Trash2 className="w-4 h-4" />
                Delete {selectedLeadIds.length.toLocaleString('en-IN')} Lead(s)
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Single Row Soft-Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(rowDeleteTarget)}
        onClose={() => setRowDeleteTarget(null)}
        title="Are you sure you want to delete this lead?"
        text={`"${rowDeleteTarget?.name || rowDeleteTarget?.company || 'Selected lead'}" (${rowDeleteTarget?.operationalCompany || rowDeleteTarget?.company || 'Direct Lead'}) will be moved to Trash and removed from active CRM lists. Call logs, recordings, and notes will be preserved.`}
        onConfirm={async () => {
          if (!rowDeleteTarget) return;
          const id = rowDeleteTarget.id;
          setRowDeleteTarget(null);
          const res = await fetch(`/api/crm/leads/${id}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            setSelectedLeadIds((ids) => ids.filter((x) => x !== id));
            await store.refresh();
            setReloadTick((t) => t + 1);
            toast.success('Lead moved to Trash');
          } else {
            toast.error(data?.error || 'Failed to delete lead');
          }
        }}
      />

      {/* Deleted Leads / Trash & Recovery Modal (Admin & Developer) */}
      <Modal
        open={trashOpen}
        onClose={() => {
          if (!trashProcessing) setTrashOpen(false);
        }}
        title="Deleted Leads · Trash & Recovery"
        description="Restore deleted leads with all original details and call history, or permanently remove them."
        wide
        testid="leads-trash-modal"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#778196]">
              {trashItems.length} deleted lead(s) in Trash · {selectedTrashIds.length} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {trashItems.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setSelectedTrashIds(
                      selectedTrashIds.length === trashItems.length ? [] : trashItems.map((t: any) => t.id)
                    )
                  }
                  data-testid="trash-select-all-btn"
                >
                  {selectedTrashIds.length === trashItems.length ? 'Deselect All' : 'Select All'}
                </Button>
              )}
              <Button
                size="sm"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-restore-selected-btn"
                onClick={async () => {
                  setTrashProcessing(true);
                  try {
                    const res = await fetch('/api/crm/leads/bulk-delete', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'restore' }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data?.error || 'Restore failed');
                    toast.success(`Restored ${data.processed || 0} lead(s)`);
                    setSelectedTrashIds([]);
                    await loadTrashLeads();
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                  } catch (err: any) {
                    toast.error(err?.message || 'Restore failed');
                  } finally {
                    setTrashProcessing(false);
                  }
                }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Selected ({selectedTrashIds.length})
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-perm-delete-open-btn"
                onClick={() => setTrashPermConfirmOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Permanently Delete ({selectedTrashIds.length})
              </Button>
            </div>
          </div>

          {trashLoading ? (
            <div className="py-10 text-center text-xs text-[#778196]">Loading deleted leads…</div>
          ) : trashItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#778196] rounded-xl bg-[#F4F6FA] border border-[#E1E5ED]">
              Trash is empty. Deleted leads appear here for safe recovery.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
              {trashItems.map((t: any) => {
                const checked = selectedTrashIds.includes(t.id);
                return (
                  <div key={t.id} className="px-3.5 py-2.5 flex items-center gap-3 hover:bg-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedTrashIds((prev) =>
                          checked ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      data-testid={`trash-checkbox-${t.id}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#1C2433] truncate">
                        {t.name && String(t.name).trim() ? t.name : 'Name not provided'}
                      </p>
                      <p className="text-[11px] text-[#778196] truncate">
                        {t.operationalCompany || t.company || 'Direct Lead'} · {t.phone || 'No phone'} · Deleted by{' '}
                        {t.deletedBy || 'Admin'} ({t.deletedAt ? formatIstDateTime(t.deletedAt) : '—'})
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={trashProcessing}
                      data-testid={`trash-restore-${t.id}`}
                      onClick={async () => {
                        setTrashProcessing(true);
                        try {
                          const res = await fetch('/api/crm/leads/bulk-delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ leadIds: [t.id], mode: 'restore' }),
                          });
                          if (!res.ok) throw new Error('Restore failed');
                          toast.success('Lead restored');
                          setSelectedTrashIds((prev) => prev.filter((x) => x !== t.id));
                          await loadTrashLeads();
                          await store.refresh();
                          setReloadTick((tTick) => tTick + 1);
                        } catch {
                          toast.error('Failed to restore lead');
                        } finally {
                          setTrashProcessing(false);
                        }
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          {trashPermConfirmOpen && (
            <div
              className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2.5 text-xs"
              data-testid="trash-perm-confirm-box"
            >
              <p className="font-semibold text-[#bf3f47]">
                Permanently delete {selectedTrashIds.length} lead(s) from Trash?
              </p>
              <p className="text-[#5B6478]">
                This cannot be undone. Historical call logs, recordings, and notes will remain intact in PostgreSQL.
              </p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setTrashPermConfirmOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={trashProcessing}
                  data-testid="trash-perm-delete-confirm-btn"
                  onClick={async () => {
                    setTrashProcessing(true);
                    try {
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'permanent' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Permanent delete failed');
                      toast.success(`Permanently deleted ${data.processed || 0} lead(s)`);
                      setSelectedTrashIds([]);
                      setTrashPermConfirmOpen(false);
                      await loadTrashLeads();
                      await store.refresh();
                    } catch (err: any) {
                      toast.error(err?.message || 'Permanent delete failed');
                    } finally {
                      setTrashProcessing(false);
                    }
                  }}
                >
                  Confirm Permanent Delete
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Category-Wise, Quantity & Multi-Caller Distribution Modal */}
      <Modal
        open={allocOpen}
        onClose={() => {
          if (!assigning) setAllocOpen(false);
        }}
        title="Bulk allocate leads by category, quantity & caller"
        description="Allocate leads by company/category, source tab, or stage using quantity or multi-caller distribution."
        testid="bulk-allocate-modal"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#778196]">
                Companies / Categories ({allocCategories.length > 0 ? `${allocCategories.length} selected` : 'Single / All'})
              </span>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  className="text-brand font-semibold hover:underline"
                  onClick={() => setAllocCategories(categoryOptions.map(([cat]) => cat))}
                >
                  Select all companies
                </button>
                {allocCategories.length > 0 && (
                  <button
                    type="button"
                    className="text-[#778196] hover:underline"
                    onClick={() => setAllocCategories([])}
                  >
                    Clear multi-select
                  </button>
                )}
              </div>
            </div>
            <div className="max-h-28 overflow-y-auto flex flex-wrap gap-1.5 p-2 rounded-xl neu-inset">
              {categoryOptions.map(([cat, c]) => {
                const checked = allocCategories.includes(cat);
                return (
                  <label
                    key={cat}
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] cursor-pointer border transition-colors ${
                      checked
                        ? 'bg-brand/10 border-brand/40 text-[#1C2433] font-semibold'
                        : 'bg-white/70 border-[#E1E5ED] text-[#778196]'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setAllocCategories((prev) =>
                          e.target.checked ? [...prev, cat] : prev.filter((x) => x !== cat)
                        )
                      }
                      className="accent-[#1D4ED8]"
                    />
                    <span className="truncate max-w-[130px]">{cat}</span>
                    <span className="text-[10px] opacity-80">({c.unassigned}/{c.total})</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-2.5">
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#778196] mb-1">Single Category Filter</span>
              <select
                className={inputCls}
                value={allocCategory}
                disabled={allocCategories.length > 0}
                onChange={(e) => setAllocCategory(e.target.value)}
                data-testid="alloc-category-select"
              >
                <option value="ALL">All Categories ({allLeads.length})</option>
                {categoryOptions.map(([cat, c]) => (
                  <option key={cat} value={cat}>
                    {cat} ({c.total} · {c.unassigned} unass.)
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#778196] mb-1">Source / Tab</span>
              <select
                className={inputCls}
                value={allocSource}
                onChange={(e) => setAllocSource(e.target.value)}
                data-testid="alloc-source-select"
              >
                <option value="ALL">All Sources</option>
                {SOURCES.map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#778196] mb-1">Stage</span>
              <select
                className={inputCls}
                value={allocStage}
                onChange={(e) => setAllocStage(e.target.value)}
                data-testid="alloc-stage-select"
              >
                <option value="ALL">All Stages</option>
                {STAGES.map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl neu-surface text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 cursor-pointer text-[#1C2433]">
                <input
                  type="checkbox"
                  checked={allocIncludeAssigned}
                  onChange={(e) => setAllocIncludeAssigned(e.target.checked)}
                  className="accent-[#1D4ED8]"
                  data-testid="alloc-include-assigned"
                />
                Include already-assigned leads (Reassign)
              </label>
              {selectedLeadIds.length > 0 && (
                <label className="flex items-center gap-1.5 cursor-pointer text-[#1C2433]">
                  <input
                    type="checkbox"
                    checked={allocUseSelected}
                    onChange={(e) => setAllocUseSelected(e.target.checked)}
                    className="accent-[#1D4ED8]"
                  />
                  Only {selectedLeadIds.length} table-selected
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5" data-testid="alloc-counts-bar">
              <Badge tone="success">Available (Unassigned): {allocAvailableUnassignedCount}</Badge>
              <Badge tone="neutral">Already Assigned: {allocAlreadyAssignedCount}</Badge>
              <Badge tone="info">Selected: {allocPlan.totalAllocated}</Badge>
              <Badge tone="warning">
                Remaining: {Math.max(0, allocEligibleLeads.length - allocPlan.totalAllocated)}
              </Badge>
            </div>
          </div>

          <Segmented
            testid="alloc-mode"
            options={[
              { value: 'quantity', label: 'By Quantity' },
              { value: 'equal', label: 'Equal Split' },
              { value: 'custom', label: 'Custom Split' },
            ]}
            value={allocMode}
            onChange={(v: any) => {
              setAllocMode(v);
              if (v === 'equal') {
                setAllocQuantity(allocEligibleLeads.length);
              } else if (v === 'quantity' && allocQuantity > allocEligibleLeads.length) {
                setAllocQuantity(Math.min(8, allocEligibleLeads.length));
              }
            }}
          />

          {allocMode === 'quantity' && (
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block">
                <span className="block text-xs font-semibold text-[#778196] mb-1">Assign to Caller</span>
                <select
                  className={inputCls}
                  value={allocSingleCaller}
                  onChange={(e) => setAllocSingleCaller(e.target.value)}
                  data-testid="alloc-single-caller"
                >
                  {callerOptions.map((c) => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label className="block">
                <span className="block text-xs font-semibold text-[#778196] mb-1">Number of leads</span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, allocEligibleLeads.length)}
                  className={inputCls}
                  value={allocQuantity}
                  onChange={(e) => setAllocQuantity(Math.max(0, Number(e.target.value) || 0))}
                  data-testid="alloc-quantity-input"
                />
              </label>
            </div>
          )}

          {allocMode === 'equal' && (
            <div className="space-y-3">
              <div className="flex flex-wrap gap-3 text-xs">
                {callerOptions.filter((c) => c !== 'Workspace Admin').map((c) => (
                  <label key={c} className="flex items-center gap-1.5 cursor-pointer text-[#1C2433]">
                    <input
                      type="checkbox"
                      checked={allocEqualCallers.includes(c)}
                      onChange={(e) =>
                        setAllocEqualCallers((prev) =>
                          e.target.checked ? [...prev, c] : prev.filter((x) => x !== c)
                        )
                      }
                      className="accent-[#1D4ED8]"
                    />
                    {c}
                  </label>
                ))}
              </div>
              <label className="block">
                <span className="block text-xs font-semibold text-[#778196] mb-1">
                  Total leads to distribute equally (max {allocEligibleLeads.length})
                </span>
                <input
                  type="number"
                  min={1}
                  max={Math.max(1, allocEligibleLeads.length)}
                  className={inputCls}
                  value={allocQuantity}
                  onChange={(e) => setAllocQuantity(Math.max(0, Number(e.target.value) || 0))}
                  data-testid="alloc-equal-total-input"
                />
              </label>
            </div>
          )}

          {allocMode === 'custom' && allocCategories.length > 0 && (
            <div className="max-h-52 overflow-auto rounded-xl border border-[#E1E5ED] bg-white/80">
              <table className="w-full text-[11px] text-left">
                <thead className="bg-[#EEF1F6] text-[#778196] sticky top-0">
                  <tr>
                    <th className="px-2.5 py-1.5">Company / Category</th>
                    <th className="px-2 py-1.5 text-center">Eligible</th>
                    <th className="px-2 py-1.5">Caller 1</th>
                    <th className="px-2 py-1.5">Caller 2</th>
                    <th className="px-2 py-1.5">Caller 3</th>
                    <th className="px-2 py-1.5 text-center">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E1E5ED]">
                  {allocCategories.map((comp) => {
                    const compPool = allocEligibleLeads.filter((l: any) => getLeadCategory(l) === comp);
                    const rowCounts = allocCompanyMatrix[comp] || {};
                    const req = (rowCounts['Caller 1'] || 0) + (rowCounts['Caller 2'] || 0) + (rowCounts['Caller 3'] || 0);
                    const rem = compPool.length - req;
                    return (
                      <tr key={comp}>
                        <td className="px-2.5 py-1.5 font-medium text-[#1C2433] max-w-[140px] truncate">{comp}</td>
                        <td className="px-2 py-1.5 text-center tabular-nums">{compPool.length}</td>
                        {['Caller 1', 'Caller 2', 'Caller 3'].map((c) => (
                          <td key={c} className="px-1.5 py-1">
                            <input
                              type="number"
                              min={0}
                              max={compPool.length}
                              className="w-16 h-7 rounded-lg neu-inset px-2 text-xs text-[#1C2433] outline-none"
                              value={rowCounts[c] || 0}
                              onChange={(e) => {
                                const val = Math.max(0, Number(e.target.value) || 0);
                                setAllocCompanyMatrix((prev) => ({
                                  ...prev,
                                  [comp]: { ...(prev[comp] || {}), [c]: val },
                                }));
                              }}
                              data-testid={`alloc-matrix-${comp}-${c.toLowerCase().replace(/\s+/g, '')}`}
                            />
                          </td>
                        ))}
                        <td className={`px-2 py-1.5 text-center font-semibold tabular-nums ${rem < 0 ? 'text-[#E15B63]' : 'text-[#26A879]'}`}>
                          {rem}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {allocMode === 'custom' && allocCategories.length === 0 && (
            <div className="grid grid-cols-3 gap-2.5">
              {['Caller 1', 'Caller 2', 'Caller 3'].map((c) => (
                <label key={c} className="block">
                  <span className="block text-xs font-semibold text-[#778196] mb-1">{c}</span>
                  <input
                    type="number"
                    min={0}
                    className={inputCls}
                    value={allocCustomCounts[c] || 0}
                    onChange={(e) =>
                      setAllocCustomCounts((prev) => ({
                        ...prev,
                        [c]: Math.max(0, Number(e.target.value) || 0),
                      }))
                    }
                    data-testid={`alloc-custom-${c.toLowerCase().replace(/\s+/g, '')}`}
                  />
                </label>
              ))}
            </div>
          )}

          <div className="p-3 rounded-xl neu-surface text-xs space-y-1" data-testid="alloc-summary">
            <p className="font-semibold text-[#1C2433]">
              Allocation Summary ({allocCategories.length > 0 ? `${allocCategories.length} companies` : allocCategory === 'ALL' ? 'All Categories' : allocCategory} · {allocSource === 'ALL' ? 'All Sources' : allocSource})
            </p>
            {allocPlan.groups.length === 0 ? (
              <p className="text-[#778196]">Adjust quantity or filters to preview allocation.</p>
            ) : (
              <div className="space-y-0.5 text-[#1C2433]">
                {allocPlan.perCompanyPreview.map((p) => (
                  <p key={p.company} className="text-[11px] text-[#778196]">
                    <span className="font-semibold text-[#1C2433]">{p.company}:</span>{' '}
                    {Object.entries(p.counts).map(([k, v]) => `${k}: ${v}`).join(' · ')}
                  </p>
                ))}
                <p className="font-medium">
                  {allocPlan.groups.map((g) => `${g.owner}: ${g.leadIds.length}`).join(' · ')} (Total: {allocPlan.totalAllocated} · Remaining: {Math.max(0, allocEligibleLeads.length - allocPlan.totalAllocated)})
                </p>
              </div>
            )}
            {allocPlan.companyOverflowErrors.map((err) => (
              <p key={err} className="text-[#E15B63] font-medium">{err}</p>
            ))}
            {allocPlan.customRequested > allocEligibleLeads.length && (
              <p className="text-[#E15B63] font-medium">
                Requested {allocPlan.customRequested} leads exceeds {allocEligibleLeads.length} eligible leads.
              </p>
            )}
            {allocPlan.reassignCount > 0 && (
              <p className="text-[#E7A23A] font-medium">
                Warning: {allocPlan.reassignCount} of these leads are already assigned and will be reassigned.
              </p>
            )}
          </div>

          {assigning && allocProgress > 0 && (
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] text-[#778196]">
                <span>{allocBatchStatus || 'Saving allocations to PostgreSQL…'}</span>
                <span>{allocProgress}%</span>
              </div>
              <div className="h-2 rounded-full bg-[#E1E5ED] overflow-hidden">
                <div className="h-full bg-brand transition-all duration-300" style={{ width: `${allocProgress}%` }} />
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" disabled={assigning} onClick={() => setAllocOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={assigning}
              disabled={
                assigning ||
                allocPlan.totalAllocated === 0 ||
                allocPlan.customRequested > allocEligibleLeads.length ||
                allocPlan.companyOverflowErrors.length > 0
              }
              data-testid="alloc-confirm-btn"
              onClick={async () => {
                if (assigning) return;
                setAssigning(true);
                setAllocProgress(5);
                setAllocBatchStatus('Preparing allocation batches…');
                try {
                  // Flatten into safe 250-lead batches so 2,000+ leads never time out
                  const flatPairs: Array<{ owner: string; id: string }> = [];
                  for (const g of allocPlan.groups) {
                    for (const id of g.leadIds) flatPairs.push({ owner: g.owner, id });
                  }
                  const BATCH_SIZE = 250;
                  const totalBatches = Math.ceil(flatPairs.length / BATCH_SIZE);
                  let totalUpdated = 0;
                  const failedBatches: number[] = [];

                  for (let b = 0; b < totalBatches; b++) {
                    const slice = flatPairs.slice(b * BATCH_SIZE, (b + 1) * BATCH_SIZE);
                    const byOwner: Record<string, string[]> = {};
                    for (const p of slice) {
                      if (!byOwner[p.owner]) byOwner[p.owner] = [];
                      byOwner[p.owner].push(p.id);
                    }
                    const batchAllocations = Object.entries(byOwner).map(([owner, leadIds]) => ({ owner, leadIds }));
                    setAllocBatchStatus(`Allocating batch ${b + 1} of ${totalBatches} (${Math.min((b + 1) * BATCH_SIZE, flatPairs.length)}/${flatPairs.length} leads)…`);
                    setAllocProgress(Math.round(((b + 0.5) / totalBatches) * 95));

                    let ok = false;
                    let lastErr: any = null;
                    for (let attempt = 1; attempt <= 2 && !ok; attempt++) {
                      try {
                        const res = await fetch('/api/crm/leads/assign', {
                          method: 'POST',
                          headers: { 'Content-Type': 'application/json' },
                          body: JSON.stringify({
                            allocations: batchAllocations,
                            category: allocCategories.length > 0 ? allocCategories.join(', ') : allocCategory === 'ALL' ? 'All Categories' : allocCategory,
                          }),
                        });
                        const data = await res.json().catch(() => ({}));
                        if (!res.ok) throw new Error(data?.error || `Batch ${b + 1} failed (${res.status})`);
                        totalUpdated += data.updatedCount || slice.length;
                        ok = true;
                      } catch (err: any) {
                        lastErr = err;
                        if (attempt < 2) await new Promise((r) => setTimeout(r, 400));
                      }
                    }
                    if (!ok) {
                      failedBatches.push(b + 1);
                      toast.error(lastErr?.message || `Batch ${b + 1} failed`);
                    }
                  }

                  setAllocProgress(100);
                  await store.refresh();
                  if (failedBatches.length === 0) {
                    setSelectedLeadIds([]);
                    setAllocOpen(false);
                    toast.success(`Allocated ${totalUpdated} lead(s) successfully`);
                  } else {
                    toast.warning(`Allocated ${totalUpdated} leads; ${failedBatches.length} batch(es) failed (${failedBatches.join(', ')})`);
                  }
                } catch (err: any) {
                  toast.error(err?.message || 'Bulk allocation failed');
                } finally {
                  setAssigning(false);
                  setAllocProgress(0);
                  setAllocBatchStatus('');
                }
              }}
            >
              <UserCheck className="w-4 h-4" />
              Confirm Allocation ({allocPlan.totalAllocated})
            </Button>
          </div>
        </div>
      </Modal>

      {/* Safe Bulk Delete Confirmation Modal */}
      <Modal
        open={deleteConfirmOpen}
        onClose={() => {
          if (!deleting) setDeleteConfirmOpen(false);
        }}
        title="Are you sure you want to delete these leads?"
        description="Selected leads will be moved to Trash and removed from active CRM lists and dashboards."
        testid="bulk-delete-confirm-modal"
      >
        <div className="space-y-4">
          {(() => {
            const selectedSet = new Set(selectedLeadIds);
            const matched = [...(serverItems || []), ...allLeads].filter((l: any) => selectedSet.has(l.id));
            const uniqueMatched = Array.from(new Map(matched.map((l: any) => [l.id, l])).values());
            const companies = Array.from(
              new Set(uniqueMatched.map((l: any) => l.operationalCompany || l.company || 'Direct Lead').filter(Boolean))
            );
            return (
              <>
                <div className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2 text-xs text-[#1C2433]">
                  <div className="flex items-center gap-2 font-semibold text-[#bf3f47]">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {selectedLeadIds.length.toLocaleString('en-IN')} lead(s) will be removed from active CRM lists
                    </span>
                  </div>
                  <p className="text-[#5B6478]">
                    Call logs, recordings, notes, and follow-up history will remain preserved. You can restore deleted leads from Trash anytime.
                  </p>
                  {companies.length > 0 && (
                    <p className="text-[#1C2433]">
                      <span className="font-semibold">Company / Category:</span> {companies.slice(0, 5).join(', ')}
                      {companies.length > 5 ? ` (+${companies.length - 5} more)` : ''}
                    </p>
                  )}
                </div>

                {uniqueMatched.length > 0 && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#778196]">
                      Selected Records Preview
                    </p>
                    <div className="max-h-36 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
                      {uniqueMatched.slice(0, 6).map((l: any) => (
                        <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
                          <span className="font-medium text-[#1C2433] truncate">
                            {l.name && String(l.name).trim() ? l.name : 'Name not provided'}
                          </span>
                          <span className="text-[#778196] shrink-0">
                            {l.operationalCompany || l.company || 'Direct Lead'} · {l.phone || 'No phone'}
                          </span>
                        </div>
                      ))}
                      {selectedLeadIds.length > 6 && (
                        <div className="px-3 py-1.5 text-[11px] text-[#778196] bg-[#F4F6FA]">
                          …and {(selectedLeadIds.length - 6).toLocaleString('en-IN')} more lead(s)
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {deleteProgress && (
                  <div className="space-y-1.5" data-testid="bulk-delete-progress">
                    <div className="flex justify-between text-xs font-medium text-[#1C2433]">
                      <span>Moving leads to Trash…</span>
                      <span className="tabular-nums">
                        {deleteProgress.done.toLocaleString('en-IN')} / {deleteProgress.total.toLocaleString('en-IN')}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#E1E5ED] overflow-hidden">
                      <div
                        className="h-full bg-[#E15B63] transition-all duration-200"
                        style={{
                          width: `${Math.min(100, Math.round((deleteProgress.done / Math.max(1, deleteProgress.total)) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                {deleteReport && (
                  <div
                    className="p-3 rounded-xl bg-[#26A879]/10 border border-[#26A879]/30 text-xs text-[#1d855f]"
                    data-testid="bulk-delete-report"
                  >
                    Moved <strong>{deleteReport.processed.toLocaleString('en-IN')}</strong> lead(s) to Trash
                    {deleteReport.skipped > 0 ? ` (${deleteReport.skipped} skipped)` : ''}.
                  </div>
                )}
              </>
            );
          })()}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#E1E5ED]">
            <Button variant="secondary" disabled={deleting} onClick={() => setDeleteConfirmOpen(false)}>
              {deleteReport ? 'Close' : 'Cancel'}
            </Button>
            {!deleteReport && (
              <Button
                variant="danger"
                loading={deleting}
                disabled={deleting || selectedLeadIds.length === 0}
                data-testid="bulk-delete-confirm-btn"
                onClick={async () => {
                  setDeleting(true);
                  const total = selectedLeadIds.length;
                  setDeleteProgress({ done: 0, total });
                  try {
                    const BATCH_SIZE = 500;
                    let totalProcessed = 0;
                    let totalSkipped = 0;
                    for (let b = 0; b < total; b += BATCH_SIZE) {
                      const slice = selectedLeadIds.slice(b, b + BATCH_SIZE);
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: slice, mode: 'soft' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Bulk delete failed');
                      totalProcessed += Number(data.processed || 0);
                      totalSkipped += Number(data.skipped || 0);
                      setDeleteProgress({ done: Math.min(total, b + slice.length), total });
                    }
                    setDeleteReport({ processed: totalProcessed, skipped: totalSkipped });
                    setSelectedLeadIds([]);
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                    toast.success(`Moved ${totalProcessed.toLocaleString('en-IN')} lead(s) to Trash`);
                  } catch (err: any) {
                    toast.error(err?.message || 'Bulk delete failed');
                  } finally {
                    setDeleting(false);
                  }
                }}
              >
                <Trash2 className="w-4 h-4" />
                Delete {selectedLeadIds.length.toLocaleString('en-IN')} Lead(s)
              </Button>
            )}
          </div>
        </div>
      </Modal>

      {/* Single Row Soft-Delete Confirmation Modal */}
      <ConfirmModal
        open={Boolean(rowDeleteTarget)}
        onClose={() => setRowDeleteTarget(null)}
        title="Are you sure you want to delete this lead?"
        text={`"${rowDeleteTarget?.name || rowDeleteTarget?.company || 'Selected lead'}" (${rowDeleteTarget?.operationalCompany || rowDeleteTarget?.company || 'Direct Lead'}) will be moved to Trash and removed from active CRM lists. Call logs, recordings, and notes will be preserved.`}
        onConfirm={async () => {
          if (!rowDeleteTarget) return;
          const id = rowDeleteTarget.id;
          setRowDeleteTarget(null);
          const res = await fetch(`/api/crm/leads/${id}`, { method: 'DELETE' });
          const data = await res.json().catch(() => ({}));
          if (res.ok) {
            setSelectedLeadIds((ids) => ids.filter((x) => x !== id));
            await store.refresh();
            setReloadTick((t) => t + 1);
            toast.success('Lead moved to Trash');
          } else {
            toast.error(data?.error || 'Failed to delete lead');
          }
        }}
      />

      {/* Deleted Leads / Trash & Recovery Modal (Admin & Developer) */}
      <Modal
        open={trashOpen}
        onClose={() => {
          if (!trashProcessing) setTrashOpen(false);
        }}
        title="Deleted Leads · Trash & Recovery"
        description="Restore deleted leads with all original details and call history, or permanently remove them."
        wide
        testid="leads-trash-modal"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-[#778196]">
              {trashItems.length} deleted lead(s) in Trash · {selectedTrashIds.length} selected
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {trashItems.length > 0 && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setSelectedTrashIds(
                      selectedTrashIds.length === trashItems.length ? [] : trashItems.map((t: any) => t.id)
                    )
                  }
                  data-testid="trash-select-all-btn"
                >
                  {selectedTrashIds.length === trashItems.length ? 'Deselect All' : 'Select All'}
                </Button>
              )}
              <Button
                size="sm"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-restore-selected-btn"
                onClick={async () => {
                  setTrashProcessing(true);
                  try {
                    const res = await fetch('/api/crm/leads/bulk-delete', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'restore' }),
                    });
                    const data = await res.json().catch(() => ({}));
                    if (!res.ok) throw new Error(data?.error || 'Restore failed');
                    toast.success(`Restored ${data.processed || 0} lead(s)`);
                    setSelectedTrashIds([]);
                    await loadTrashLeads();
                    await store.refresh();
                    setReloadTick((t) => t + 1);
                  } catch (err: any) {
                    toast.error(err?.message || 'Restore failed');
                  } finally {
                    setTrashProcessing(false);
                  }
                }}
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Restore Selected ({selectedTrashIds.length})
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={trashProcessing || selectedTrashIds.length === 0}
                data-testid="trash-perm-delete-open-btn"
                onClick={() => setTrashPermConfirmOpen(true)}
              >
                <Trash2 className="w-3.5 h-3.5" />
                Permanently Delete ({selectedTrashIds.length})
              </Button>
            </div>
          </div>

          {trashLoading ? (
            <div className="py-10 text-center text-xs text-[#778196]">Loading deleted leads…</div>
          ) : trashItems.length === 0 ? (
            <div className="py-10 text-center text-xs text-[#778196] rounded-xl bg-[#F4F6FA] border border-[#E1E5ED]">
              Trash is empty. Deleted leads appear here for safe recovery.
            </div>
          ) : (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] bg-white text-xs">
              {trashItems.map((t: any) => {
                const checked = selectedTrashIds.includes(t.id);
                return (
                  <div key={t.id} className="px-3.5 py-2.5 flex items-center gap-3 hover:bg-[#F8FAFC]">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setSelectedTrashIds((prev) =>
                          checked ? prev.filter((x) => x !== t.id) : [...prev, t.id]
                        )
                      }
                      data-testid={`trash-checkbox-${t.id}`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-[#1C2433] truncate">
                        {t.name && String(t.name).trim() ? t.name : 'Name not provided'}
                      </p>
                      <p className="text-[11px] text-[#778196] truncate">
                        {t.operationalCompany || t.company || 'Direct Lead'} · {t.phone || 'No phone'} · Deleted by{' '}
                        {t.deletedBy || 'Admin'} ({t.deletedAt ? formatIstDateTime(t.deletedAt) : '—'})
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={trashProcessing}
                      data-testid={`trash-restore-${t.id}`}
                      onClick={async () => {
                        setTrashProcessing(true);
                        try {
                          const res = await fetch('/api/crm/leads/bulk-delete', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ leadIds: [t.id], mode: 'restore' }),
                          });
                          if (!res.ok) throw new Error('Restore failed');
                          toast.success('Lead restored');
                          setSelectedTrashIds((prev) => prev.filter((x) => x !== t.id));
                          await loadTrashLeads();
                          await store.refresh();
                          setReloadTick((tTick) => tTick + 1);
                        } catch {
                          toast.error('Failed to restore lead');
                        } finally {
                          setTrashProcessing(false);
                        }
                      }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </Button>
                  </div>
                );
              })}
            </div>
          )}

          {trashPermConfirmOpen && (
            <div
              className="p-3.5 rounded-xl bg-[#E15B63]/10 border border-[#E15B63]/30 space-y-2.5 text-xs"
              data-testid="trash-perm-confirm-box"
            >
              <p className="font-semibold text-[#bf3f47]">
                Permanently delete {selectedTrashIds.length} lead(s) from Trash?
              </p>
              <p className="text-[#5B6478]">
                This cannot be undone. Historical call logs, recordings, and notes will remain intact in PostgreSQL.
              </p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setTrashPermConfirmOpen(false)}>
                  Cancel
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  loading={trashProcessing}
                  data-testid="trash-perm-delete-confirm-btn"
                  onClick={async () => {
                    setTrashProcessing(true);
                    try {
                      const res = await fetch('/api/crm/leads/bulk-delete', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ leadIds: selectedTrashIds, mode: 'permanent' }),
                      });
                      const data = await res.json().catch(() => ({}));
                      if (!res.ok) throw new Error(data?.error || 'Permanent delete failed');
                      toast.success(`Permanently deleted ${data.processed || 0} lead(s)`);
                      setSelectedTrashIds([]);
                      setTrashPermConfirmOpen(false);
                      await loadTrashLeads();
                      await store.refresh();
                    } catch (err: any) {
                      toast.error(err?.message || 'Permanent delete failed');
                    } finally {
                      setTrashProcessing(false);
                    }
                  }}
                >
                  Confirm Permanent Delete
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  );
}

export function LeadDetailView({ leadId }: { leadId?: string }) {
  const store = useStore();
  const call = useCall();
  const { state } = store;
  const router = useRouter();
  const params = useParams();
  const id = leadId || (params?.id as string);

  const isCaller = state.session?.role === 'Caller';
  const rawLead = (state.leads || []).find((l: any) => l.id === id);
  const lead = isCaller && !isLeadOwnedByUser(rawLead, state.session, state.employees || []) ? null : rawLead;
  const [edit, setEdit] = useState(false);
  const [del, setDel] = useState(false);
  const [note, setNote] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [editingNoteBody, setEditingNoteBody] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [showAllActivity, setShowAllActivity] = useState(false);
  const [timelineFilter, setTimelineFilter] = useState<'all' | 'calls' | 'notes' | 'followups' | 'status'>('all');
  const [fuOpen, setFuOpen] = useState(false);
  const [fuTitle, setFuTitle] = useState('');
  const [fuDate, setFuDate] = useState(todayIso);
  const [fuTime, setFuTime] = useState('11:00');
  const [savingFu, setSavingFu] = useState(false);

  if (!lead) {
    return (
      <Card className="p-8">
        <Empty
          title="Lead not found"
          text="This lead may have been deleted or moved."
          action={
            <Button
              onClick={() => {
                const saved =
                  typeof window !== 'undefined' ? window.sessionStorage.getItem('aetherx_leads_return_url') : '';
                router.push(saved && saved.startsWith('/app/leads') ? saved : '/app/leads');
              }}
            >
              Back to leads
            </Button>
          }
        />
      </Card>
    );
  }

  const notes = (state.notes || []).filter((n: any) =>
    n.leadId
      ? n.leadId === lead.id
      : n.related === lead.name ||
        (lead.company && lead.company !== 'Direct Lead' && n.related === lead.company)
  );
  const leadPhone10 = String(lead.phone || '').replace(/\D/g, '').slice(-10);
  const currentUserName = state.session?.name;
  const calls = (state.calls || [])
    .filter((c: any) => {
      if (isCaller && c.employeeId !== state.session?.id && c.agent !== currentUserName) return false;
      if (c.leadId) return c.leadId === lead.id;
      const cPhone10 = String(c.phone || '').replace(/\D/g, '').slice(-10);
      if (leadPhone10 && cPhone10 && leadPhone10 === cPhone10) return true;
      return c.contact && c.contact === lead.name;
    })
    .sort((a: any, b: any) =>
      String(a.startTime || a.timestamp || a.createdAt || a.date || '').localeCompare(
        String(b.startTime || b.timestamp || b.createdAt || b.date || '')
      )
    );

  const callStats = {
    total: calls.length,
    completed: calls.filter((c: any) => c.technicalResult === 'Answered/Connected').length,
    missed: calls.filter((c: any) => ['No Answer', 'Rejected', 'Unavailable'].includes(c.technicalResult)).length,
    busy: calls.filter((c: any) => c.technicalResult === 'Busy').length,
    failed: calls.filter((c: any) => c.technicalResult === 'Failed').length,
  };

  const formatActivityIst = (ts: any) => {
    if (!ts) return '—';
    const raw = String(ts).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return fmtDate(raw);
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return fmtDate(raw);
    return (
      d.toLocaleString('en-IN', {
        timeZone: 'Asia/Kolkata',
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
      }) + ' IST'
    );
  };

  const leadFollowUps = (state.reminders || [])
    .filter((r: any) => {
      if (r.leadId && r.leadId === lead.id) return true;
      if (r.related && (r.related === lead.name || (lead.company && lead.company !== 'Direct Lead' && r.related === lead.company))) {
        return true;
      }
      const titleLower = String(r.title || '').toLowerCase();
      if (lead.name && titleLower.includes(String(lead.name).toLowerCase())) return true;
      if (leadPhone10 && String(r.title || '').includes(leadPhone10)) return true;
      return false;
    })
    .map((r: any) => {
      const dueStr = `${r.due || ''}T${r.time || '23:59'}:00+05:30`;
      const dueMs = Date.parse(dueStr);
      const isOverdue = !r.done && Number.isFinite(dueMs) && dueMs < Date.now();
      return {
        ...r,
        fuState: r.done ? 'Completed' : isOverdue ? 'Overdue' : 'Upcoming',
      };
    })
    .sort((a: any, b: any) => String(b.due || '').localeCompare(String(a.due || '')));

  const upcomingFollowUps = leadFollowUps.filter((r: any) => r.fuState === 'Upcoming');
  const overdueFollowUps = leadFollowUps.filter((r: any) => r.fuState === 'Overdue');
  const completedFollowUps = leadFollowUps.filter((r: any) => r.fuState === 'Completed');

  const leadActivityLogs = (state.activity || []).filter((a: any) => {
    const target = String(a.target || '').trim().toLowerCase();
    return (
      target === String(lead.name || '').trim().toLowerCase() ||
      (lead.id && target === String(lead.id).toLowerCase())
    );
  });

  const timeline = [
    ...calls.map((c: any) => ({
      id: `call-${c.id}`,
      category: 'calls' as const,
      callObj: c,
      t: c.startTime || c.timestamp || c.createdAt || c.date || lead.created,
      text: `${c.direction || 'Outbound'} call — ${c.disposition || 'Pending Classification'}${c.technicalResult ? ` (${c.technicalResult})` : ''}${c.notes ? ` · "${c.notes}"` : ''}`,
      k: 'Call',
      author: c.agent || 'Caller',
    })),
    ...notes.map((n: any) => ({
      id: `note-${n.id}`,
      category: 'notes' as const,
      noteObj: n,
      t: n.createdAt || n.date || n.updatedAt || lead.created,
      text: n.body || n.title || '',
      k: n.type === 'Call' || n.callId ? 'Call Note' : 'Lead Note',
      author: n.author,
      callId: n.callId || '',
      editedBy: n.editedBy || '',
      editedAt: n.editedAt || '',
    })),
    ...leadFollowUps.map((r: any) => ({
      id: `fu-${r.id}`,
      category: 'followups' as const,
      t: r.createdAt || (r.due ? `${r.due}T${r.time || '11:00'}:00+05:30` : lead.created),
      text: `${r.done ? 'Completed follow-up' : r.fuState === 'Overdue' ? 'Overdue follow-up' : 'Scheduled follow-up'}: ${r.title} (${fmtDate(r.due)}${r.time ? ` at ${r.time}` : ''})`,
      k: 'Follow-up',
      author: r.owner || 'Assigned Caller',
    })),
    ...(lead.assignmentHistory || []).map((h: any, idx: number) => ({
      id: `assign-${idx}`,
      category: 'status' as const,
      t: h.at || lead.created,
      text: `Reassigned from ${h.from} to ${h.to} by ${h.by || 'Admin'}`,
      k: 'Assignment',
      author: h.by || 'Admin',
    })),
    ...leadActivityLogs
      .filter((a: any) => /stage|status|updated/i.test(String(a.what || '')))
      .map((a: any, idx: number) => ({
        id: `status-${a.id || idx}`,
        category: 'status' as const,
        t: a.time || a.createdAt || lead.created,
        text: `${a.who} ${a.what} (${a.target})`,
        k: 'Status',
        author: a.who,
      })),
    {
      id: 'created',
      category: 'status' as const,
      t: lead.createdAt || lead.created || todayIso,
      text: `Lead captured from ${lead.source} and assigned to ${lead.owner || 'Unassigned'}`,
      k: 'Created',
      author: 'System',
    },
  ].sort((a, b) => {
    const ta = Date.parse(String(a.t || ''));
    const tb = Date.parse(String(b.t || ''));
    if (Number.isFinite(ta) && Number.isFinite(tb)) return tb - ta;
    return String(b.t).localeCompare(String(a.t));
  });

  const filteredTimeline =
    timelineFilter === 'all' ? timeline : timeline.filter((item) => item.category === timelineFilter);
  const visibleTimeline = showAllActivity ? filteredTimeline : filteredTimeline.slice(0, 12);

  const stageIdx = STAGES.indexOf(lead.status);
  const isDNC = lead.status === 'Do Not Call' || lead.dnc;

  return (
    <div>
      <button
        onClick={() => {
          const saved =
            typeof window !== 'undefined' ? window.sessionStorage.getItem('aetherx_leads_return_url') : '';
          router.push(saved && saved.startsWith('/app/leads') ? saved : '/app/leads');
        }}
        className="flex items-center gap-1.5 text-sm text-[#778196] hover:text-slate-800 mb-4 transition-colors"
        data-testid="lead-back-btn"
      >
        <ArrowLeft className="w-4 h-4" />
        All leads
      </button>

      {isDNC && (
        <div className="p-3.5 bg-red-50 border border-red-200 rounded-xl mb-4 flex items-center gap-3 text-red-900 text-sm">
          <div className="w-8 h-8 rounded-full bg-red-100 flex items-center justify-center shrink-0">
            <span className="text-red-700 font-bold text-xs">DNC</span>
          </div>
          <div>
            <p className="font-semibold text-sm">Do Not Call (DNC) Active</p>
            <p className="text-xs text-red-700">
              This contact has opted out. Outbound calling and messaging workflows must remain suppressed.
            </p>
          </div>
        </div>
      )}

      <div className="flex flex-col md:flex-row md:items-center gap-4 mb-6 fade-up">
        <Avatar name={lead.name} size={56} />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight text-[#1C2433]" data-testid="lead-detail-name">
              {lead.name}
            </h1>
            {isDNC && (
              <span className="text-xs bg-red-100 text-red-700 font-semibold px-2 py-0.5 rounded">Do Not Call</span>
            )}
          </div>
          <p className="text-[#778196] text-sm flex flex-wrap items-center gap-2 mt-0.5">
            <span>{lead.company || 'Direct Lead'}</span>
            {lead.operationalCompany && (
              <Badge tone={lead.operationalCompany === 'BrainNeti' ? 'info' : 'brand'}>
                {lead.operationalCompany}
              </Badge>
            )}
            {Number(lead.value) > 0 && <span>· {inr(lead.value)}</span>}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={!lead.phone || isDNC}
            onClick={() =>
              call.startCall({
                phone: lead.phone,
                contactName: lead.name,
                company: lead.company,
                leadId: lead.id,
              })
            }
            data-testid="lead-call-btn"
          >
            <Phone className="w-4 h-4 text-[#26A879]" />
            {lead.phone ? `Call ${lead.phone}` : 'No phone'}
          </Button>
          <Button variant="secondary" onClick={() => setEdit(true)} data-testid="lead-edit-btn">
            <Pencil className="w-4 h-4" />
            Edit
          </Button>
          {!isCaller && (
            <Button variant="secondary" onClick={() => setDel(true)} data-testid="lead-delete-btn">
              <Trash2 className="w-4 h-4" />
              Delete
            </Button>
          )}
          <Button
            disabled={['Won', 'Converted'].includes(lead.status)}
            onClick={() => convertLead(store, lead)}
            data-testid="lead-convert-btn"
          >
            <UserCheck className="w-4 h-4" />
            {['Won', 'Converted'].includes(lead.status) ? 'Converted' : 'Convert to customer'}
          </Button>
        </div>
      </div>

      {/* Stage Progression Bar */}
      <Card className="p-4 mb-4 overflow-x-auto">
        <div className="flex gap-1.5 min-w-[760px]" data-testid="lead-stage-bar">
          {STAGES.map((s, i) => {
            const isPassed = i <= stageIdx && !['Not Interested', 'Do Not Call'].includes(lead.status);
            const isCurrent = lead.status === s;
            const isDncOrLost = ['Not Interested', 'Do Not Call'].includes(s) && lead.status === s;
            return (
              <button
                key={s}
                data-testid={`lead-stage-${s.toLowerCase().replace(/\s/g, '-')}`}
                onClick={async () => {
                  await store.update('leads', lead.id, {
                    status: s,
                    dnc: s === 'Do Not Call' ? true : lead.dnc,
                  });
                  await store.log(state.session?.name || 'User', `changed status to ${s}`, lead.name, 'lead');
                  toast.success(`Stage set to ${s}`);
                }}
                className={cn(
                  'flex-1 h-9 px-2 text-[11px] font-medium rounded-md transition-colors truncate',
                  isCurrent ? 'ring-2 ring-brand font-semibold' : '',
                  isPassed ? 'text-white' : 'bg-slate-100 text-[#778196] hover:bg-slate-200',
                  isDncOrLost && 'bg-red-500 text-white'
                )}
                style={isPassed && !isDncOrLost ? { background: STAGE_COLOR[s] || 'var(--brand)' } : undefined}
                title={s}
              >
                {s}
              </button>
            );
          })}
        </div>
      </Card>

      {/* 3-Section Spacious Lead Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Rail: Section A (Lead Overview) + Section C (Follow-ups) */}
        <div className="lg:col-span-4 space-y-6">
          {/* A. LEAD OVERVIEW */}
          <Card variant="clean" className="p-5 sm:p-6 space-y-5" data-testid="lead-overview-section">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#1C2433]">Lead Overview</h2>
              <Badge>{lead.status || 'New'}</Badge>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-start gap-3 text-[#1C2433]">
                <Phone className="w-4 h-4 text-[#778196] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-[#778196]">Phone</p>
                  <p className="font-medium tabular-nums">{lead.phone || '—'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 text-[#1C2433]">
                <Mail className="w-4 h-4 text-[#778196] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-[#778196]">Email</p>
                  <p className="font-medium break-all">{lead.email || '—'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3 text-[#1C2433]">
                <MapPin className="w-4 h-4 text-[#778196] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] uppercase tracking-wider text-[#778196]">Location</p>
                  <p className="font-medium">
                    {[lead.locality, lead.city, lead.state, lead.country, lead.pincode]
                      .filter((v) => v && String(v).trim())
                      .join(', ') || '—'}
                  </p>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 pt-4 border-t border-[#E1E5ED] text-sm">
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Company</p>
                <p className="font-medium text-[#1C2433] mt-0.5">
                  {lead.operationalCompany || lead.company || 'Direct Lead'}
                </p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Campaign</p>
                <p className="font-medium text-[#1C2433] mt-0.5">{lead.campaignName || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Source</p>
                <p className="font-medium text-[#1C2433] mt-0.5">{lead.source || '—'}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Priority</p>
                <div className="mt-0.5">
                  <Badge>{lead.priority || 'Medium'}</Badge>
                </div>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Created</p>
                <p className="font-medium text-[#1C2433] mt-0.5">{fmtDate(lead.created)}</p>
              </div>
              <div>
                <p className="text-[11px] uppercase tracking-wider text-[#778196]">Last Called</p>
                <p className="font-medium text-[#1C2433] mt-0.5">
                  {lead.lastCalled ? fmtDate(lead.lastCalled) : 'Never'}
                </p>
              </div>
            </div>

            <label className="block pt-4 border-t border-[#E1E5ED]">
              <span className="text-xs font-medium text-[#778196]">
                Assigned caller {isCaller && '(Admin only)'}
              </span>
              <select
                data-testid="lead-assign-select"
                disabled={isCaller}
                className={cn(inputCls, 'mt-1.5', isCaller && 'bg-slate-100 cursor-not-allowed opacity-80')}
                value={lead.owner || ''}
                onChange={(e) => {
                  const oldOwner = lead.owner || 'Unassigned';
                  const newOwner = e.target.value;
                  const nowIso = new Date().toISOString();
                  const history = [
                    {
                      from: oldOwner,
                      to: newOwner || 'Unassigned',
                      assigned_by: state.session?.name || 'Admin',
                      assigned_to: newOwner || 'Unassigned',
                      company_id: lead.operationalCompany || '',
                      assigned_at: nowIso,
                      at: nowIso,
                      by: state.session?.name || 'Admin',
                    },
                    ...(lead.assignmentHistory || []),
                  ];
                  store.update('leads', lead.id, { owner: newOwner, assignedAt: nowIso, assignmentHistory: history });
                  store.notify('Lead reassigned', `${lead.name} assigned to ${newOwner}`, 'lead');
                  toast.success(`Assigned to ${newOwner || 'Unassigned'}`);
                }}
              >
                <option value="">Unassigned</option>
                {(state.employees || []).map((e: any) => (
                  <option key={e.id}>{e.name}</option>
                ))}
              </select>
            </label>

            <div className="pt-3 border-t border-[#E1E5ED] space-y-1.5 text-xs" data-testid="lead-assignment-details">
              <div className="flex justify-between gap-2">
                <span className="text-[#778196]">Assigned At (IST)</span>
                <span className="font-medium text-[#1C2433] tabular-nums">
                  {lead.assignedAt ? formatIstDateTime(lead.assignedAt) : '—'}
                </span>
              </div>
              {Array.isArray(lead.assignmentHistory) && lead.assignmentHistory.length > 0 && (
                <div className="pt-2 space-y-1">
                  <p className="text-[10px] uppercase tracking-wider text-[#778196] font-semibold">
                    Assignment History ({lead.assignmentHistory.length})
                  </p>
                  <div className="max-h-28 overflow-y-auto space-y-1">
                    {lead.assignmentHistory.slice(0, 5).map((h: any, idx: number) => (
                      <div key={idx} className="text-[11px] bg-[#F5F6FA] px-2.5 py-1.5 rounded-lg flex justify-between gap-2">
                        <span className="text-[#1C2433] truncate">
                          {h.from || 'Unassigned'} → <strong>{h.assigned_to || h.to || 'Unassigned'}</strong> (by {h.assigned_by || h.by || 'Admin'})
                        </span>
                        <span className="text-[#778196] shrink-0 tabular-nums">
                          {h.assigned_at || h.at ? formatIstDateTime(h.assigned_at || h.at) : '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {lead.notes && (
              <div className="pt-4 border-t border-[#E1E5ED]">
                <p className="text-[11px] uppercase tracking-wider text-[#778196] mb-1">Lead Summary</p>
                <p className="text-xs text-[#1C2433] leading-relaxed whitespace-pre-wrap break-words bg-[#F5F6FA] p-3 rounded-xl">
                  {lead.notes}
                </p>
              </div>
            )}
          </Card>

          {/* C. FOLLOW-UPS */}
          <Card variant="clean" className="p-5 sm:p-6 space-y-4" data-testid="lead-followups-section">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[#1C2433]">Follow-ups</h2>
                <p className="text-xs text-[#778196] mt-0.5">
                  {upcomingFollowUps.length} upcoming · {overdueFollowUps.length} overdue · {completedFollowUps.length} completed
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setFuOpen((v) => !v)}>
                <Plus className="w-3.5 h-3.5" />
                Schedule
              </Button>
            </div>

            {fuOpen && (
              <form
                className="p-3.5 rounded-xl neu-surface space-y-3"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (savingFu) return;
                  setSavingFu(true);
                  try {
                    await store.add('reminders', {
                      title: fuTitle.trim() || `Follow-up with ${lead.name}`,
                      type: 'Follow-up',
                      due: fuDate || todayIso,
                      time: fuTime || '11:00',
                      owner: lead.owner || state.session?.name || 'Caller',
                      done: false,
                      auto: false,
                      leadId: lead.id,
                      related: lead.name,
                      operationalCompany: lead.operationalCompany || '',
                    });
                    await store.update('leads', lead.id, { nextFollowUp: fuDate || todayIso });
                    setFuTitle('');
                    setFuOpen(false);
                    toast.success('Follow-up scheduled');
                  } catch {
                    toast.error('Failed to schedule follow-up');
                  } finally {
                    setSavingFu(false);
                  }
                }}
              >
                <input
                  value={fuTitle}
                  onChange={(e) => setFuTitle(e.target.value)}
                  placeholder={`Follow-up with ${lead.name}`}
                  className={inputCls}
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="date"
                    value={fuDate}
                    onChange={(e) => setFuDate(e.target.value)}
                    className={inputCls}
                    required
                  />
                  <input
                    type="time"
                    value={fuTime}
                    onChange={(e) => setFuTime(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" size="sm" variant="secondary" onClick={() => setFuOpen(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" loading={savingFu} disabled={savingFu}>
                    Save Follow-up
                  </Button>
                </div>
              </form>
            )}

            {leadFollowUps.length === 0 ? (
              <p className="text-xs text-[#778196] py-2">
                No follow-ups scheduled for this lead yet.
                {lead.nextFollowUp ? ` Next follow-up date: ${fmtDate(lead.nextFollowUp)}.` : ''}
              </p>
            ) : (
              <div className="space-y-2.5">
                {leadFollowUps.map((r: any) => (
                  <div
                    key={r.id}
                    className={cn(
                      'p-3.5 rounded-xl border text-xs space-y-2 transition-colors',
                      r.fuState === 'Overdue'
                        ? 'bg-[#E15B63]/5 border-[#E15B63]/30'
                        : r.fuState === 'Completed'
                        ? 'bg-[#F5F6FA] border-[#E1E5ED] opacity-80'
                        : 'bg-white border-[#E1E5ED]'
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className={cn('font-semibold text-[#1C2433]', r.done && 'line-through text-[#778196]')}>
                        {r.title}
                      </p>
                      <Badge
                        tone={
                          r.fuState === 'Overdue'
                            ? 'danger'
                            : r.fuState === 'Completed'
                            ? 'success'
                            : 'warning'
                        }
                      >
                        {r.fuState}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#778196]">
                      <span>
                        {fmtDate(r.due)} {r.time ? `· ${r.time} IST` : ''} · {r.owner || 'Unassigned'}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await store.update('reminders', r.id, { done: !r.done });
                          toast.success(r.done ? 'Follow-up reopened' : 'Follow-up marked complete');
                        }}
                        className="font-semibold text-brand hover:underline"
                      >
                        {r.done ? 'Reopen' : 'Mark Done'}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Right Workspace: Section B (Notes & Activity Timeline) */}
        <div className="lg:col-span-8 space-y-6">
          <Card variant="clean" className="p-5 sm:p-6 space-y-5" data-testid="lead-activity-section">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#1C2433]">Activity Timeline & Notes</h2>
                <p className="text-xs text-[#778196] mt-0.5">
                  {notes.length} note{notes.length === 1 ? '' : 's'} · {callStats.total} call{callStats.total === 1 ? '' : 's'} ({callStats.completed} connected) · Newest first
                </p>
              </div>
            </div>

            {/* Prominent Add Note Box */}
            <form
              className="p-4 rounded-2xl neu-surface space-y-3"
              onSubmit={async (e) => {
                e.preventDefault();
                const trimmed = note.trim();
                if (!trimmed || savingNote) return;
                setSavingNote(true);
                try {
                  const res = await store.add('notes', {
                    title: 'Lead note',
                    body: trimmed,
                    type: 'Lead',
                    leadId: lead.id,
                    related: lead.name,
                    author: state.session?.name || 'You',
                    authorId: state.session?.id || '',
                    date: new Date().toISOString(),
                    pinned: false,
                  });
                  if (!res) throw new Error('Failed to save note');
                  setNote('');
                  toast.success('Note saved to lead history');
                } catch (err: any) {
                  toast.error(err?.message || 'Failed to save note. Please retry.');
                } finally {
                  setSavingNote(false);
                }
              }}
            >
              <label className="block">
                <span className="block text-xs font-semibold text-[#1C2433] mb-1.5">Add a Note</span>
                <textarea
                  data-testid="lead-note-input"
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Write call observations, parent/founder requirements, or next steps…"
                  className={`${inputCls} min-h-[84px] py-2.5 resize-y w-full bg-white`}
                />
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-[#778196]">
                  Saved permanently to PostgreSQL with your name and IST timestamp
                </span>
                <Button
                  type="submit"
                  loading={savingNote}
                  disabled={savingNote || !note.trim()}
                  data-testid="lead-note-submit"
                >
                  {savingNote ? 'Saving…' : 'Save Note'}
                </Button>
              </div>
            </form>

            {/* Timeline Filter Pills */}
            <div className="flex flex-wrap items-center gap-2 pt-1" data-testid="lead-timeline-filters">
              {(
                [
                  { id: 'all', label: `All (${timeline.length})` },
                  { id: 'notes', label: `Notes (${timeline.filter((i) => i.category === 'notes').length})` },
                  { id: 'calls', label: `Calls (${timeline.filter((i) => i.category === 'calls').length})` },
                  { id: 'followups', label: `Follow-ups (${timeline.filter((i) => i.category === 'followups').length})` },
                  { id: 'status', label: `Status & Assignments (${timeline.filter((i) => i.category === 'status').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  data-testid={`lead-timeline-filter-${tab.id}`}
                  onClick={() => {
                    setTimelineFilter(tab.id);
                    setShowAllActivity(false);
                  }}
                  className={cn(
                    'px-3 py-1.5 rounded-full text-xs font-medium transition-colors',
                    timelineFilter === tab.id
                      ? 'bg-brand text-white shadow-sm'
                      : 'bg-[#F0F2F7] text-[#5B6478] hover:bg-[#E4E8F0]'
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {/* Spacious Activity Entries */}
            {visibleTimeline.length === 0 ? (
              <p className="text-xs text-[#778196] py-6 text-center">
                No activities match this filter yet.
              </p>
            ) : (
              <div className="space-y-3" data-testid="lead-notes-timeline">
                {visibleTimeline.map((t: any) => {
                  const n = t.noteObj;
                  const c = t.callObj;
                  const isPrivileged = state.session?.role === 'Admin' || state.session?.role === 'Developer';
                  const isNoteAuthor =
                    n &&
                    ((n.authorId && n.authorId === state.session?.id) ||
                      String(n.author || '').trim().toLowerCase() ===
                        String(state.session?.name || '').trim().toLowerCase());
                  const canModifyNote =
                    Boolean(n) && (isPrivileged || (isNoteAuthor && n.type !== 'Call' && !n.callId));
                  const isEditing = Boolean(n && editingNoteId === n.id);

                  return (
                    <div
                      key={t.id}
                      data-testid={n ? `lead-note-item-${n.id}` : undefined}
                      className="p-4 rounded-xl bg-white border border-[#E1E5ED] shadow-[0_1px_3px_rgba(28,36,51,0.04)] space-y-2"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <Badge
                            tone={
                              n
                                ? t.k === 'Call Note'
                                  ? 'info'
                                  : 'brand'
                                : c
                                ? 'success'
                                : t.k === 'Follow-up'
                                ? 'warning'
                                : 'neutral'
                            }
                          >
                            {t.k}
                          </Badge>
                          {t.author && (
                            <span className="font-semibold text-[#1C2433]">{t.author}</span>
                          )}
                          <span className="text-[#778196]">· {formatActivityIst(t.t)}</span>
                          {t.callId && (
                            <span className="text-[11px] text-[#778196]">· Related call linked</span>
                          )}
                        </div>
                        {canModifyNote && !isEditing && (
                          <div className="flex items-center gap-3 text-xs">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingNoteId(n.id);
                                setEditingNoteBody(n.body || '');
                              }}
                              className="text-[#778196] hover:text-brand font-medium"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                try {
                                  await store.remove('notes', n.id);
                                  toast.success('Note deleted');
                                } catch {
                                  toast.error('Failed to delete note');
                                }
                              }}
                              className="text-[#778196] hover:text-[#E15B63] font-medium"
                            >
                              Delete
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="space-y-2 pt-1">
                          <textarea
                            rows={3}
                            value={editingNoteBody}
                            onChange={(e) => setEditingNoteBody(e.target.value)}
                            className={`${inputCls} w-full py-2 text-sm`}
                          />
                          <div className="flex gap-2">
                            <Button
                              size="sm"
                              loading={savingEdit}
                              disabled={savingEdit || !editingNoteBody.trim()}
                              onClick={async () => {
                                setSavingEdit(true);
                                try {
                                  await store.update('notes', n.id, { body: editingNoteBody.trim() });
                                  setEditingNoteId(null);
                                  toast.success('Note updated');
                                } catch {
                                  toast.error('Failed to update note');
                                } finally {
                                  setSavingEdit(false);
                                }
                              }}
                            >
                              Save Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={savingEdit}
                              onClick={() => setEditingNoteId(null)}
                            >
                              Cancel
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <p className="text-sm text-[#1C2433] leading-relaxed whitespace-pre-wrap break-words">
                          {t.text}
                        </p>
                      )}

                      {c && (
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#F0F2F7] text-xs">
                          <span className="text-[#778196] tabular-nums">
                            Connected talk-time: {formatTalkDuration(getConnectedTalkSeconds(c))}
                          </span>
                          {c.recordingUrl && String(c.recordingStatus || '').toLowerCase() === 'available' ? (
                            <div className="flex items-center gap-2">
                              <audio src={c.recordingUrl} controls preload="none" className="h-7 w-44" />
                              <a
                                href={`${c.recordingUrl}?download=1`}
                                title="Download private recording"
                                className="text-[#778196] hover:text-brand p-1 rounded"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                            </div>
                          ) : c.recordingStatus === 'Processing' || c.recordingStatus === 'Failed' ? (
                            <button
                              type="button"
                              onClick={async () => {
                                const res = await fetch('/api/plivo/recordings/sync', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ callId: c.id }),
                                });
                                const d = await res.json().catch(() => ({}));
                                toast[d.status === 'Available' ? 'success' : 'info'](
                                  d.status === 'Available'
                                    ? 'Recording recovered!'
                                    : `Recording status: ${d.status || c.recordingStatus}`
                                );
                                await store.refresh();
                              }}
                              className="text-[11px] font-medium text-brand hover:underline"
                            >
                              {c.recordingStatus} · Retry
                            </button>
                          ) : (
                            <span className="text-[11px] text-[#778196]">Recording Not Available</span>
                          )}
                        </div>
                      )}

                      {t.editedBy && (
                        <p className="text-[11px] text-[#778196]">
                          Edited by {t.editedBy} · {formatActivityIst(t.editedAt)}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {filteredTimeline.length > 12 && (
              <div className="pt-2 border-t border-[#E1E5ED]">
                <button
                  type="button"
                  onClick={() => setShowAllActivity((v) => !v)}
                  className="text-xs font-semibold text-brand hover:underline"
                >
                  {showAllActivity
                    ? 'Show recent 12 activities'
                    : `Show all ${filteredTimeline.length} activities (older history)`}
                </button>
              </div>
            )}
          </Card>
        </div>
      </div>

      <FormModal
        open={edit}
        onClose={() => setEdit(false)}
        title="Edit lead"
        fields={FIELDS.leads(state)}
        initial={lead}
        onSubmit={(v: any) => {
          store.update('leads', lead.id, v);
          toast.success('Lead updated');
        }}
      />

      <ConfirmModal
        open={del}
        onClose={() => setDel(false)}
        title="Are you sure you want to delete this lead?"
        text={`"${lead.name || lead.company || 'This lead'}" (${lead.operationalCompany || lead.company || 'Direct Lead'}) will be moved to Trash and removed from active CRM lists. Call logs, recordings, and notes remain preserved and can be restored from Trash.`}
        onConfirm={async () => {
          await store.remove('leads', lead.id);
          toast.success('Lead moved to Trash');
          const saved =
            typeof window !== 'undefined' ? window.sessionStorage.getItem('aetherx_leads_return_url') : '';
          router.push(saved && saved.startsWith('/app/leads') ? saved : '/app/leads');
        }}
      />
    </div>
  );
}
