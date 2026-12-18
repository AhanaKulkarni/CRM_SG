import { SOURCES, PRIORITIES } from './fields';

/**
 * Full RFC-4180 CSV parser supporting multi-line quoted descriptions and escaped quotes.
 */
export function parseCsvRecords(text: string): Record<string, string>[] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const firstLine = cleanText.split(/\r?\n/).find((l) => l.trim().length > 0) || '';
  const commaCount = (firstLine.match(/,/g) || []).length;
  const semiCount = (firstLine.match(/;/g) || []).length;
  const tabCount = (firstLine.match(/\t/g) || []).length;
  const delimiter = tabCount > commaCount && tabCount >= semiCount ? '\t' : semiCount > commaCount ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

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
      } else if (ch === delimiter) {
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

  return matrixToRecords(rows);
}

/**
 * Converts a 2D cell matrix (from Excel or CSV) into keyed records,
 * automatically skipping leading title/blank rows to find the real header row.
 */
export function matrixToRecords(rows: any[][]): Record<string, string>[] {
  if (!rows || rows.length < 2) return [];

  const headerHints = [
    'name',
    'phone',
    'mobile',
    'contact',
    'email',
    'company',
    'category',
    'city',
    'source',
    'status',
  ];

  let headerIdx = 0;
  let bestScore = -1;
  const scanLimit = Math.min(25, rows.length - 1);
  for (let r = 0; r < scanLimit; r++) {
    const cells = (rows[r] || []).map((c) => String(c ?? '').replace(/[\u00A0\s]+/g, ' ').trim());
    const nonEmpty = cells.filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const hintHits = nonEmpty.filter((c) =>
      headerHints.some((h) => c.toLowerCase().includes(h))
    ).length;
    const score = hintHits * 10 + nonEmpty.length;
    if (score > bestScore) {
      bestScore = score;
      headerIdx = r;
    }
  }

  const rawHeaders = (rows[headerIdx] || []).map((h, i) => {
    const clean = String(h ?? '').replace(/[\u00A0\s]+/g, ' ').trim();
    return clean || `Column_${i + 1}`;
  });

  // Ensure unique header names if spreadsheet has duplicate column headers
  const seen = new Map<string, number>();
  const headers = rawHeaders.map((h) => {
    const count = seen.get(h) || 0;
    seen.set(h, count + 1);
    return count === 0 ? h : `${h}_${count + 1}`;
  });

  const out: Record<string, string>[] = [];
  for (let r = headerIdx + 1; r < rows.length; r++) {
    const vals = rows[r] || [];
    const obj: Record<string, string> = {};
    let hasValue = false;
    headers.forEach((h, idx) => {
      const val = String(vals[idx] ?? '').trim();
      if (val !== '') hasValue = true;
      obj[h] = val;
    });
    if (hasValue) out.push(obj);
  }
  return out;
}

export function normalizeLeadPhone(raw: string | number = '', countryCode: string | number = '91'): string {
  let str = String(raw ?? '').trim();
  if (!str) return '';
  // Handle Excel float / scientific notation (e.g. "9.742244414e+9" or "9742244414.0")
  if (/^\d+(\.\d+)?[eE][+-]?\d+$/.test(str)) {
    const num = Number(str);
    if (Number.isFinite(num)) str = Math.round(num).toFixed(0);
  } else if (/^\+?\d+\.0+$/.test(str)) {
    str = str.replace(/\.0+$/, '');
  }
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
  return 0;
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
  {
    key: 'name',
    label: 'Full Name',
    required: true,
    aliases: ['full name', 'name', 'lead name', 'founder name', 'contact name', 'client name', 'customer name', 'person name'],
  },
  {
    key: 'phone',
    label: 'Phone Number',
    required: true,
    aliases: ['mobile number', 'mobile no', 'phone number', 'phone no', 'contact number', 'contact no', 'mobile', 'phone', 'telephone', 'whatsapp', 'whatsapp number', 'cell', 'primary phone'],
  },
  {
    key: 'company',
    label: 'Company / Category',
    aliases: ['company name', 'company', 'category', 'organization', 'organisation', 'startup name', 'business name', 'firm', 'brand'],
  },
  { key: 'email', label: 'Email', aliases: ['email', 'work email', 'email address', 'e-mail', 'mail'] },
  { key: 'city', label: 'City', aliases: ['city', 'location', 'state', 'region', 'town'] },
  { key: 'source', label: 'Source', aliases: ['source', 'lead source', 'channel', 'campaign'] },
  { key: 'priority', label: 'Priority', aliases: ['priority', 'urgency'] },
  { key: 'value', label: 'Deal Value', aliases: ['value', 'deal value', 'seeking amout', 'seeking amount', 'amount', 'budget'] },
  { key: 'owner', label: 'Assigned Caller', aliases: ['owner', 'assigned to', 'assigned caller', 'caller', 'agent'] },
  { key: 'notes', label: 'Notes', aliases: ['notes', 'description', 'tagline', 'comments', 'remarks'] },
];

export type ColumnMapping = Partial<Record<LeadMappingFieldKey, string>>;

export function autoDetectColumnMapping(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const cleanHeaders = headers.map((h) => h.trim()).filter(Boolean);
  const usedHeaders = new Set<string>();

  const NON_PERSON_NAME_QUALIFIERS = [
    'industry',
    'plan',
    'file',
    'sheet',
    'stage',
    'state',
    'city',
    'country',
    'video',
    'thumb',
    'company',
    'business',
    'organisation',
    'organization',
    'startup',
    'brand',
    'firm',
  ];

  // Pass 1: exact normalized match
  for (const field of CRM_LEAD_MAPPING_FIELDS) {
    for (const alias of field.aliases) {
      const exact = cleanHeaders.find(
        (h) => !usedHeaders.has(h) && h.toLowerCase().replace(/[_-]+/g, ' ').trim() === alias
      );
      if (exact) {
        mapping[field.key] = exact;
        usedHeaders.add(exact);
        break;
      }
    }
  }

  // Pass 2: token / word-boundary match (never match substrings like "hotel" -> "tel",
  // and never map "Industry Name" / "Plan Name" etc. to person "Full Name")
  for (const field of CRM_LEAD_MAPPING_FIELDS) {
    if (mapping[field.key]) continue;
    const partial = cleanHeaders.find((h) => {
      if (usedHeaders.has(h)) return false;
      const norm = h.toLowerCase().replace(/[_-]+/g, ' ').trim();
      const tokens = norm.split(/\s+/);
      if (field.key === 'name' && NON_PERSON_NAME_QUALIFIERS.some((q) => tokens.includes(q))) {
        return false;
      }
      return field.aliases.some((alias) => {
        if (alias.includes(' ')) return norm.includes(alias);
        return tokens.includes(alias);
      });
    });
    if (partial) {
      mapping[field.key] = partial;
      usedHeaders.add(partial);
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

  const pickedCompany = pick('company');
  const mappedCompany = pickedCompany || (base.company && base.company !== 'Direct Lead' ? base.company : '') || 'Direct Lead';
  const mappedEmail = pick('email') || base.email;
  const countryCode = getField(row, 'Country Code', 'country_code') || '91';
  const rawMappedPhone = pick('phone');
  const mappedPhone = rawMappedPhone ? normalizeLeadPhone(rawMappedPhone, countryCode) : base.phone;

  const pickedName = pick('name');
  const cleanBaseName = base.name && base.name !== 'Direct Lead' ? base.name : '';
  const cleanCompanyForName = mappedCompany && mappedCompany !== 'Direct Lead' ? mappedCompany : '';
  const emailHandle = mappedEmail ? mappedEmail.split('@')[0] : '';
  const mappedName = pickedName || cleanBaseName || cleanCompanyForName || emailHandle || mappedPhone;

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

export function normalizePhoneKey(phone: string = ''): string {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 7) return '';
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function normalizeWorkspaceKey(lead: any): string {
  const raw = String(lead?.operationalCompany || lead?.company || '').trim().toLowerCase();
  if (raw.includes('brainneti')) return 'brainneti';
  if (raw.includes('startappguru')) return 'startappguru';
  return '';
}

export class LeadDuplicateIndex {
  private byPhone = new Map<string, any>();
  private byEmail = new Map<string, any>();
  private byNameCompany = new Map<string, any>();

  constructor(leads: any[] = []) {
    for (const l of leads) this.add(l);
  }

  add(lead: any) {
    const ws = normalizeWorkspaceKey(lead);
    const p = normalizePhoneKey(lead?.phone);
    if (p) {
      const pKey = ws ? `${ws}|${p}` : p;
      if (!this.byPhone.has(pKey)) this.byPhone.set(pKey, lead);
      if (!this.byPhone.has(p)) this.byPhone.set(p, lead);
    }
    const e = String(lead?.email || '').trim().toLowerCase();
    if (e) {
      const eKey = ws ? `${ws}|${e}` : e;
      if (!this.byEmail.has(eKey)) this.byEmail.set(eKey, lead);
      if (!this.byEmail.has(e)) this.byEmail.set(e, lead);
    }
    const n = String(lead?.name || '').trim().toLowerCase();
    const c = String(lead?.company || '').trim().toLowerCase();
    if (n && c && n !== 'direct lead' && c !== 'direct lead' && !p && !e) {
      const key = ws ? `${ws}|${n}|${c}` : `${n}|${c}`;
      if (!this.byNameCompany.has(key)) this.byNameCompany.set(key, lead);
    }
  }

  findMatch(lead: any): { matched: any; by: 'phone' | 'email' | 'name_company' } | null {
    const ws = normalizeWorkspaceKey(lead);
    const p = normalizePhoneKey(lead?.phone);
    if (p) {
      if (ws) {
        const scoped = this.byPhone.get(`${ws}|${p}`);
        if (scoped) return { matched: scoped, by: 'phone' };
        // Do not auto-flag cross-company duplicates if the existing lead explicitly belongs to the OTHER workspace
        const global = this.byPhone.get(p);
        if (global && !normalizeWorkspaceKey(global)) return { matched: global, by: 'phone' };
      } else if (this.byPhone.has(p)) {
        return { matched: this.byPhone.get(p), by: 'phone' };
      }
    }
    const e = String(lead?.email || '').trim().toLowerCase();
    if (e) {
      if (ws) {
        const scoped = this.byEmail.get(`${ws}|${e}`);
        if (scoped) return { matched: scoped, by: 'email' };
        const global = this.byEmail.get(e);
        if (global && !normalizeWorkspaceKey(global)) return { matched: global, by: 'email' };
      } else if (this.byEmail.has(e)) {
        return { matched: this.byEmail.get(e), by: 'email' };
      }
    }
    const n = String(lead?.name || '').trim().toLowerCase();
    const c = String(lead?.company || '').trim().toLowerCase();
    if (!p && !e && n && c && n !== 'direct lead' && c !== 'direct lead') {
      const key = ws ? `${ws}|${n}|${c}` : `${n}|${c}`;
      if (this.byNameCompany.has(key)) return { matched: this.byNameCompany.get(key), by: 'name_company' };
    }
    return null;
  }
}

export function isDuplicateLeadRecord(lead: any, existingList: any[]): boolean {
  return Boolean(new LeadDuplicateIndex(existingList).findMatch(lead));
}

export function validateLeadCandidate(
  candidate: any,
  existingLeadsOrIndex: any[] | LeadDuplicateIndex,
  batchLeadsOrIndex: any[] | LeadDuplicateIndex = []
): { status: 'ready' | 'needs_review' | 'duplicate' | 'invalid'; dupSource?: 'crm' | 'file'; reason?: string } {
  const name = String(candidate.name || '').trim();
  const company = String(candidate.company || '').trim();
  const phoneRaw = String(candidate.phone || '').trim();
  const phoneDigits = phoneRaw.replace(/\D/g, '');
  const email = String(candidate.email || '').trim();

  const hasValidIdentity =
    (name && name.toLowerCase() !== 'direct lead') ||
    (company && company.toLowerCase() !== 'direct lead');

  if (!hasValidIdentity) {
    return { status: 'invalid', reason: 'Missing required Full Name or Company Name' };
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { status: 'invalid', reason: `Invalid Email format (${email})` };
  }

  const crmIdx =
    existingLeadsOrIndex instanceof LeadDuplicateIndex
      ? existingLeadsOrIndex
      : new LeadDuplicateIndex(existingLeadsOrIndex);
  const crmMatch = crmIdx.findMatch(candidate);
  if (crmMatch) {
    return {
      status: 'duplicate',
      dupSource: 'crm',
      reason: `Already exists in CRM (matching ${crmMatch.by === 'phone' ? 'phone' : crmMatch.by === 'email' ? 'email' : 'name+company'}: ${crmMatch.matched?.name || ''})`,
    };
  }

  const batchIdx =
    batchLeadsOrIndex instanceof LeadDuplicateIndex
      ? batchLeadsOrIndex
      : new LeadDuplicateIndex(batchLeadsOrIndex);
  const fileMatch = batchIdx.findMatch(candidate);
  if (fileMatch) {
    return {
      status: 'duplicate',
      dupSource: 'file',
      reason: `Duplicate within uploaded file (matching ${fileMatch.by === 'phone' ? 'phone' : fileMatch.by === 'email' ? 'email' : 'name+company'})`,
    };
  }

  if (!phoneDigits || phoneDigits.length < 7 || phoneDigits.length > 15) {
    return {
      status: 'needs_review',
      reason: 'Missing Phone — calling unavailable until a valid number is added',
    };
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
