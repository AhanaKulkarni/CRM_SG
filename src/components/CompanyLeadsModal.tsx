'use client';

import React, { useMemo } from 'react';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { Modal, Badge, fmtDate } from '@/components/kit';
import { getLeadCategory } from '@/lib/leadImport';

interface Props {
  open: boolean;
  onClose: () => void;
  category: string;
  allLeads: any[];
  allCalls: any[];
  reminders: any[];
}

export function CompanyLeadsModal({ open, onClose, category, allLeads, allCalls, reminders }: Props) {
  const companyLeads = useMemo(
    () => (category ? allLeads.filter((l: any) => getLeadCategory(l) === category) : []),
    [allLeads, category]
  );

  const assigned = companyLeads.filter((l: any) => Boolean(l.owner));
  const unassigned = companyLeads.filter((l: any) => !l.owner);
  const contacted = companyLeads.filter(
    (l: any) =>
      Boolean(l.lastCalled) ||
      !['New', 'Assigned'].includes(l.status) ||
      allCalls.some((c: any) => c.leadId === l.id)
  );
  const pending = companyLeads.filter((l: any) => ['New', 'Assigned'].includes(l.status));
  const converted = companyLeads.filter((l: any) => ['Won', 'Converted'].includes(l.status));
  const completedFollowUps = reminders.filter(
    (r: any) => r.done && companyLeads.some((l: any) => r.related === l.name || r.related === l.company)
  ).length;

  const callerBreakdown = useMemo(() => {
    const map: Record<string, number> = {};
    for (const l of assigned) {
      map[l.owner] = (map[l.owner] || 0) + 1;
    }
    return Object.entries(map);
  }, [assigned]);

  if (!category) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`${category} — Company Lead Section`}
      description="Complete lead status, caller allocation, follow-up & conversion breakdown"
      wide
      testid="company-leads-modal"
    >
      <div className="space-y-4 max-h-[72vh] overflow-y-auto pr-1">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Total</p>
            <p className="text-base font-bold">{companyLeads.length}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Assigned</p>
            <p className="text-base font-bold text-[#26A879]">{assigned.length}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Unassigned</p>
            <p className="text-base font-bold text-[#E7A23A]">{unassigned.length}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Contacted</p>
            <p className="text-base font-bold">{contacted.length}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Pending</p>
            <p className="text-base font-bold">{pending.length}</p>
          </div>
          <div className="p-2.5 rounded-xl neu-surface">
            <p className="text-[10px] uppercase text-[#778196]">Converted / F-ups</p>
            <p className="text-base font-bold text-brand">{converted.length} / {completedFollowUps}</p>
          </div>
        </div>

        {callerBreakdown.length > 0 && (
          <div className="flex flex-wrap gap-1.5 text-xs">
            {callerBreakdown.map(([owner, count]) => (
              <Badge key={owner} tone="brand">
                {owner}: {count}
              </Badge>
            ))}
          </div>
        )}

        <div className="rounded-xl border border-[#E1E5ED] divide-y divide-[#E1E5ED] max-h-80 overflow-auto text-xs">
          {companyLeads.slice(0, 100).map((l: any) => (
            <div key={l.id} className="px-3 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Link href={`/app/leads/${l.id}`} onClick={onClose} className="font-semibold text-[#1C2433] hover:text-brand inline-flex items-center gap-1">
                  {l.name}
                  <ArrowUpRight className="w-3 h-3" />
                </Link>
                <p className="text-[11px] text-[#778196]">
                  {l.phone || 'No phone'} · {l.email || 'No email'} · Owner: {l.owner || 'Unassigned'}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Badge>{l.status}</Badge>
                {l.lastCalled && <span className="text-[11px] text-[#778196]">{fmtDate(l.lastCalled)}</span>}
              </div>
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
