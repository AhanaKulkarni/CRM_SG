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
