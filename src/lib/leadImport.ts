import { SOURCES, PRIORITIES } from './fields';

/**
 * Full RFC-4180 CSV parser supporting multi-line quoted descriptions and escaped quotes.
 */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        row.push(field.trim());
        field = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        row.push(field.trim());
        if (row.some((c) => c !== '')) rows.push(row);
        row = [];
        field = '';
      } else {
        field += ch;
      }
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((c) => c !== '')) rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  return rows.slice(1).map((vals) => {
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = (vals[idx] ?? '').trim();
    });
    return obj;
  });
}

export function normalizeLeadPhone(raw: string | number = '', countryCode: string | number = '91'): string {
  const str = String(raw || '').trim();
  if (!str) return '';
  if (str.startsWith('+')) return '+' + str.slice(1).replace(/\D/g, '');
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  const cc = String(countryCode || '91').replace(/\D/g, '') || '91';
  if (digits.length === 10) return `+${cc}${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `+${cc}${digits.slice(1)}`;
  if (digits.length === 12 && digits.startsWith(cc)) return `+${digits}`;
  return `+${digits}`;
}

function getField(row: Record<string, any>, ...keys: string[]): string {
  const lowerMap: Record<string, any> = {};
  Object.keys(row).forEach((k) => {
    lowerMap[k.trim().toLowerCase()] = row[k];
  });
  for (const key of keys) {
    const val = lowerMap[key.toLowerCase()];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return '';
}

function parseValueEstimate(seeking: string, rawValue: string): number {
  const direct = Number(String(rawValue || '').replace(/[^\d.]/g, ''));
  if (direct > 0) return direct;
  const s = (seeking || '').toLowerCase();
  if (s.includes('above') && s.includes('5cr')) return 50000000;
  if (s.includes('1cr') || s.includes('5cr')) return 10000000;
  if (s.includes('50l')) return 5000000;
  if (s.includes('10l')) return 1000000;
  return 50000;
}

/**
 * Maps either a standard CRM row or a StartAppGuru 43-column Excel/CSV export row
 * into a clean CRM Lead record.
 */
export function mapRowToCrmLead(
  row: Record<string, any>,
  opts: { defaultOwner?: string; isCaller?: boolean; todayIso?: string } = {}
) {
  const todayIso = opts.todayIso || new Date().toISOString().slice(0, 10);
  const company = getField(row, 'Company Name', 'company', 'Organization') || 'Direct Lead';
  const email = getField(row, 'Email', 'email', 'Work Email');
  const rawPhone = getField(row, 'Mobile Number', 'Phone', 'phone', 'Mobile', 'Contact Number');
  const countryCode = getField(row, 'Country Code', 'country_code') || '91';
  const phone = normalizeLeadPhone(rawPhone, countryCode);

  const explicitName = getField(row, 'Full name', 'Name', 'name', 'Founder Name', 'Contact Name');
  const name = explicitName || company || email.split('@')[0] || phone;

  const city = getField(row, 'City', 'city') || getField(row, 'State', 'state');
  const stateName = getField(row, 'State', 'state');
  const industry = getField(row, 'Industry Name', 'Other Industry', 'industry');
  const stage = getField(row, 'Start Up Stage', 'startup_stage');
  const tagline = getField(row, 'Tagline', 'tagline');
  const website = getField(row, 'Website Url', 'website');
  const seeking = getField(row, 'Seeking Amout', 'Seeking Amount', 'seeking_amount');
  const gst = getField(row, 'Gst Number', 'GST', 'gst');
  const rawSource = getField(row, 'Source', 'source');
  const rawPriority = getField(row, 'Priority', 'priority');
  const rawOwner = getField(row, 'Owner', 'owner', 'Assigned to');
  const rawValue = getField(row, 'Value', 'value', 'Deal value');
  const rawNotes = getField(row, 'Notes', 'notes');

  const owner = opts.isCaller ? opts.defaultOwner || '' : rawOwner || opts.defaultOwner || '';
  const source = SOURCES.includes(rawSource) ? rawSource : 'Website';
  const priority = PRIORITIES.includes(rawPriority) ? rawPriority : seeking.includes('Cr') ? 'High' : 'Medium';

  const noteParts = [
    rawNotes,
    tagline ? `Tagline: ${tagline}` : '',
    industry ? `Industry: ${industry}` : '',
    stage ? `Stage: ${stage}` : '',
    seeking ? `Seeking: ${seeking}` : '',
    website ? `Website: ${website}` : '',
    stateName && city && stateName !== city ? `State: ${stateName}` : '',
    gst ? `GST: ${gst}` : '',
  ].filter(Boolean);

  return {
    name,
    company,
    email,
    phone,
    source,
    status: owner ? 'Assigned' : 'New',
    priority,
    owner,
    value: parseValueEstimate(seeking, rawValue),
    city,
    notes: noteParts.join(' | '),
    created: todayIso,
  };
}

export type LeadMappingFieldKey =
  | 'name'
  | 'phone'
  | 'company'
  | 'email'
  | 'city'
  | 'source'
  | 'priority'
  | 'value'
  | 'owner'
  | 'notes';

export const CRM_LEAD_MAPPING_FIELDS: Array<{
  key: LeadMappingFieldKey;
  label: string;
  required?: boolean;
  aliases: string[];
}> = [
  { key: 'name', label: 'Name', required: true, aliases: ['full name', 'name', 'founder name', 'contact name', 'company name'] },
  { key: 'phone', label: 'Phone', required: true, aliases: ['mobile number', 'phone', 'mobile', 'contact number', 'phone number', 'tel'] },
  { key: 'company', label: 'Company', aliases: ['company name', 'company', 'organization', 'startup name', 'business'] },
  { key: 'email', label: 'Email', aliases: ['email', 'work email', 'email address', 'e-mail'] },
  { key: 'city', label: 'City', aliases: ['city', 'location', 'state', 'region'] },
  { key: 'source', label: 'Source', aliases: ['source', 'lead source', 'channel'] },
  { key: 'priority', label: 'Priority', aliases: ['priority', 'urgency'] },
  { key: 'value', label: 'Deal Value', aliases: ['value', 'deal value', 'seeking amout', 'seeking amount', 'amount'] },
  { key: 'owner', label: 'Assigned Caller', aliases: ['owner', 'assigned to', 'assigned caller', 'caller', 'agent'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'description', 'tagline', 'comments'] },
];

export type ColumnMapping = Partial<Record<LeadMappingFieldKey, string>>;

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const cleanHeaders = headers.map((h) => h.trim()).filter(Boolean);
  for (const field of CRM_LEAD_MAPPING_FIELDS) {
    for (const alias of field.aliases) {
      const exact = cleanHeaders.find((h) => h.toLowerCase() === alias);
      if (exact) {
        mapping[field.key] = exact;
        break;
      }
    }
    if (!mapping[field.key]) {
      const partial = cleanHeaders.find((h) =>
        field.aliases.some((alias) => h.toLowerCase().includes(alias))
      );
      if (partial) mapping[field.key] = partial;
    }
  }
  return mapping;
}

export function mapRowWithMapping(
  row: Record<string, any>,
  mapping: ColumnMapping,
  opts: { defaultOwner?: string; isCaller?: boolean; todayIso?: string } = {}
) {
  const base = mapRowToCrmLead(row, opts);
  const pick = (key: LeadMappingFieldKey) => {
    const col = mapping[key];
    if (!col) return '';
    const v = row[col];
    return v !== undefined && v !== null ? String(v).trim() : '';
  };

  const mappedCompany = pick('company') || base.company;
  const mappedEmail = pick('email') || base.email;
  const countryCode = getField(row, 'Country Code', 'country_code') || '91';
  const rawMappedPhone = pick('phone');
  const mappedPhone = rawMappedPhone ? normalizeLeadPhone(rawMappedPhone, countryCode) : base.phone;
  const mappedName = pick('name') || (mapping.company ? mappedCompany : '') || base.name;
  const mappedCity = pick('city') || base.city;
  const rawSource = pick('source');
  const mappedSource = SOURCES.includes(rawSource) ? rawSource : base.source;
  const rawPriority = pick('priority');
  const mappedPriority = PRIORITIES.includes(rawPriority) ? rawPriority : base.priority;
  const rawVal = pick('value');
  const mappedValue = rawVal ? parseValueEstimate(rawVal, rawVal) : base.value;
  const rawOwner = pick('owner');
  const mappedOwner = opts.isCaller ? opts.defaultOwner || '' : rawOwner || opts.defaultOwner || base.owner;
  const mappedNotes = pick('notes') || base.notes;

  return {
    ...base,
    name: mappedName,
    company: mappedCompany,
    email: mappedEmail,
    phone: mappedPhone,
    city: mappedCity,
    source: mappedSource,
    priority: mappedPriority,
    value: mappedValue,
    owner: mappedOwner,
    status: mappedOwner ? 'Assigned' : 'New',
    notes: mappedNotes,
  };
}

export function isDuplicateLeadRecord(lead: any, existingList: any[]): boolean {
  const cleanPhone = String(lead.phone || '').replace(/\D/g, '').slice(-10);
  const cleanEmail = String(lead.email || '').trim().toLowerCase();
  const cleanName = String(lead.name || '').trim().toLowerCase();
  const cleanCompany = String(lead.company || '').trim().toLowerCase();

  return existingList.some((existing) => {
    const exPhone = String(existing.phone || '').replace(/\D/g, '').slice(-10);
    const exEmail = String(existing.email || '').trim().toLowerCase();
    const exName = String(existing.name || '').trim().toLowerCase();
    const exCompany = String(existing.company || '').trim().toLowerCase();

    if (cleanPhone && exPhone && cleanPhone === exPhone) return true;
    if (cleanEmail && exEmail && cleanEmail === exEmail) return true;
    if (cleanName && cleanCompany && exName === cleanName && exCompany === cleanCompany) return true;
    return false;
  });
}

export function validateLeadCandidate(
  candidate: any,
  existingLeads: any[],
  batchLeads: any[] = []
): { status: 'ready' | 'duplicate' | 'invalid'; reason?: string } {
  const name = String(candidate.name || '').trim();
  const phoneDigits = String(candidate.phone || '').replace(/\D/g, '');
  const email = String(candidate.email || '').trim();

  if (!name) {
    return { status: 'invalid', reason: 'Missing required Name' };
  }
  if (!phoneDigits || phoneDigits.length < 7) {
    return { status: 'invalid', reason: 'Missing or invalid Phone number (need at least 7 digits)' };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 'invalid', reason: 'Invalid Email format' };
  }
  if (isDuplicateLeadRecord(candidate, existingLeads)) {
    return { status: 'duplicate', reason: 'Already exists in CRM (matching phone, email, or name+company)' };
  }
  if (isDuplicateLeadRecord(candidate, batchLeads)) {
    return { status: 'duplicate', reason: 'Duplicate row within uploaded file' };
  }
  return { status: 'ready' };
}

export function buildFailedReportCsv(
  rows: Array<{ rowNumber: number; status: string; reason: string; lead: any }>
): string {
  const escape = (val: any) => {
    const s = String(val ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = ['Row', 'Status', 'Reason', 'Name', 'Company', 'Phone', 'Email', 'Assigned Caller'].join(',');
  const lines = rows.map((r) =>
    [
      r.rowNumber,
      r.status,
      r.reason,
      r.lead?.name || '',
      r.lead?.company || '',
      r.lead?.phone || '',
      r.lead?.email || '',
      r.lead?.owner || '',
    ]
      .map(escape)
      .join(',')
  );
  return [header, ...lines].join('\r\n');
}

export function getLeadCategory(lead: any): string {
  const explicitCat = String(lead?.category || '').trim();
  if (explicitCat) return explicitCat;
  const company = String(lead?.company || '').trim();
  const source = String(lead?.source || '').trim();
  const id = String(lead?.id || '').trim();

  if (company.toLowerCase() === 'brainneti' || source.toLowerCase().includes('brainneti')) {
    return 'Brainneti';
  }
  if (
    company.toLowerCase() === 'startappguru' ||
    source.toLowerCase().includes('startappguru') ||
    id.startsWith('sg-lead-')
  ) {
    return 'StartAppGuru';
  }
  return company || 'Direct Lead';
}
