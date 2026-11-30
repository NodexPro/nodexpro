/**
 * Client import header mapping and row checks. Codes only — no user-facing language.
 * Hebrew and English aliases are recognized regardless of UI locale.
 */

import { isValidIsraeliTeudatZehutChecksum } from '../trial/legal-identity.pure.js';

export const CLIENT_IMPORT_FIELDS = [
  'name',
  'tax_id',
  'business_type',
  'email',
  'phone',
  'website',
  'country',
  'city',
  'street',
  'postal_code',
  'company_name',
  'address',
  'notes',
] as const;

export type ClientImportField = (typeof CLIENT_IMPORT_FIELDS)[number];

export const CLIENT_IMPORT_TEMPLATE_FIELDS = [
  'name',
  'tax_id',
  'business_type',
  'email',
  'phone',
] as const;

export type ClientImportTemplateField = (typeof CLIENT_IMPORT_TEMPLATE_FIELDS)[number];

export const CLIENT_IMPORT_REQUIRED_FIELDS = ['name', 'tax_id'] as const;

export const CANONICAL_CLIENT_IMPORT_BUSINESS_TYPES = [
  'עוסק פטור',
  'עוסק מורשה',
  'שותפות',
  'חברה',
  'תאגיד',
  'אחר',
] as const;

export type CanonicalClientImportBusinessType = (typeof CANONICAL_CLIENT_IMPORT_BUSINESS_TYPES)[number];

export type ClientImportIssueCode =
  | 'NAME_MISSING'
  | 'TAX_ID_MISSING'
  | 'TAX_ID_INVALID_FORMAT'
  | 'INVALID_EMAIL'
  | 'BUSINESS_TYPE_UNMAPPED'
  | 'DUPLICATE_IN_FILE'
  | 'DUPLICATE_IN_ORGANIZATION'
  | 'UNSUPPORTED_FILE_FORMAT'
  | 'FILE_TOO_LARGE'
  | 'TOO_MANY_ROWS'
  | 'COLUMN_MAPPING_REQUIRED'
  | 'SHEET_STRUCTURE_INVALID'
  | 'GENERIC'
  | 'EMPTY_FIELDS_FILLED'
  | 'SAVE_FAILED'
  | 'RECONCILIATION_MISMATCH'
  | 'SKIPPED_BY_USER'
  | 'IMPORT_REVIEW_INCOMPLETE';

export type ParsedImportGrid = {
  headers: string[];
  rows: string[][];
  excel_rows: number[];
  skipped_blank_count: number;
  header_excel_row: number;
};

export type ClientImportColumnMap = Partial<Record<ClientImportField, string>>;

export type ClientImportColumnCollision = { field: ClientImportField; headers: string[] };

export type ClientImportHeaderRecognition = {
  recognized: Array<{ header: string; field: ClientImportField }>;
  unrecognized: string[];
  collisions: ClientImportColumnCollision[];
  missing_required: Array<'name' | 'tax_id'>;
  unmapped_with_values: string[];
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Official bilingual headers shared by mapping, preview, example modal, and .xlsx templates. */
export const CLIENT_IMPORT_TEMPLATE_COLUMNS: Array<{
  field: ClientImportTemplateField;
  he: string;
  en: string;
  width: number;
}> = [
  { field: 'name', he: 'שם לקוח', en: 'Client Name', width: 22 },
  { field: 'tax_id', he: 'ח.פ / מספר עוסק', en: 'Tax ID', width: 24 },
  { field: 'business_type', he: 'סוג עסק', en: 'Business Type', width: 18 },
  { field: 'email', he: 'אימייל', en: 'Email', width: 24 },
  { field: 'phone', he: 'טלפון', en: 'Phone', width: 16 },
];

/** Demo row only. Tax ID is checksum-valid so the downloaded file round-trips. */
export const CLIENT_IMPORT_EXAMPLE_VALUES = {
  name: 'Joe Cohen',
  tax_id: '515123453',
  business_type_he: 'חברה',
  business_type_en: 'Company',
  email: 'joe@example.com',
  phone: '0501234567',
} as const;

const NAME_ALIASES = [
  'name',
  'full_name',
  'full name',
  'display_name',
  'display name',
  'client name',
  'client_name',
  'שם',
  'שם מלא',
  'שם_מלא',
  'שם לקוח',
  'שם_לקוח',
];

const TAX_ID_ALIASES = [
  'tax_id',
  'tax id',
  'taxid',
  'hp',
  'ח.פ.',
  'ח.פ',
  'חפ',
  'תעודת זהות',
  'תעודת_זהות',
  'ת.ז.',
  'ת.ז',
  'תז',
  'מספר זהות',
  'מספר_זהות',
  'מספר עוסק',
  'מספר_עוסק',
  'ח.פ / מספר עוסק',
  'ח.פ/מספר עוסק',
  'ח.פ. / מספר עוסק',
  'חפ / מספר עוסק',
];

const OPTIONAL_ALIASES: Record<Exclude<ClientImportField, 'name' | 'tax_id'>, string[]> = {
  email: ['email', 'e-mail', 'e_mail', 'mail', 'אימייל', 'מייל', 'דוא"ל', 'דוא״ל', 'דואל', 'דוא׳ל'],
  phone: [
    'phone',
    'tel',
    'telephone',
    'mobile',
    'cell',
    'cellphone',
    'cell phone',
    'phone number',
    'mobile phone',
    'טלפון',
    'פלאפון',
    'נייד',
    'מספר טלפון',
    "מס' טלפון",
  ],
  business_type: [
    'business_type',
    'business type',
    'business-type',
    'סוג עסק',
    'סוג_עסק',
    'סוג העסק',
  ],
  website: ['website', 'web site', 'url', 'אתר אינטרנט', 'אתר', 'אתר_אינטרנט'],
  country: ['country', 'country_code', 'country code', 'מדינה'],
  city: ['city', 'עיר'],
  street: ['street', 'street address', 'רחוב'],
  postal_code: ['postal_code', 'postal code', 'zip', 'zip code', 'postcode', 'מיקוד'],
  company_name: ['company_name', 'company name', 'company', 'legal_name', 'legal name', 'שם חברה', 'שם_חברה'],
  address: ['address', 'כתובת'],
  notes: ['notes', 'note', 'הערות', 'הערה'],
};

export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function normalizeImportHeader(raw: string): string {
  return stripBom(String(raw ?? ''))
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069]/g, '')
    .replace(/\u00a0/g, ' ')
    .replace(/[‐‑‒–—―]/g, '-')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function headerMatchKeys(raw: string): string[] {
  const key = normalizeImportHeader(raw);
  if (!key) return [];
  const underscored = key.replace(/\s+/g, '_');
  const compactSlash = key.replace(/\s*\/\s*/g, '/');
  const compactSlashUnderscored = compactSlash.replace(/\s+/g, '_');
  return [...new Set([key, underscored, compactSlash, compactSlashUnderscored])];
}

function aliasMatches(alias: string, headerKeys: string[]): boolean {
  return headerMatchKeys(alias).some((key) => headerKeys.includes(key));
}

const BUSINESS_TYPE_ALIAS_TO_CANONICAL: Record<string, CanonicalClientImportBusinessType> = (() => {
  const map: Record<string, CanonicalClientImportBusinessType> = {};
  const add = (canonical: CanonicalClientImportBusinessType, aliases: string[]) => {
    for (const alias of [canonical, ...aliases]) {
      for (const key of headerMatchKeys(alias)) map[key] = canonical;
    }
  };
  add('עוסק פטור', ['vat-exempt sole proprietor', 'exempt dealer', 'osek patur', 'osek_patur']);
  add('עוסק מורשה', [
    'vat-registered sole proprietor',
    'registered dealer',
    'authorized dealer',
    'authorized_dealer',
    'osek murshe',
    'osek_murshe',
  ]);
  add('שותפות', ['partnership']);
  add('חברה', ['company', 'ltd', 'בע"מ', 'בע״מ', 'בעמ']);
  add('תאגיד', ['corporation', 'corporate', 'other corporation']);
  add('אחר', ['other']);
  return map;
})();

export function fieldForHeader(raw: string): ClientImportField | null {
  const headerKeys = headerMatchKeys(raw);
  if (!headerKeys.length) return null;
  if (NAME_ALIASES.some((alias) => aliasMatches(alias, headerKeys))) return 'name';
  if (TAX_ID_ALIASES.some((alias) => aliasMatches(alias, headerKeys))) return 'tax_id';
  for (const [field, aliases] of Object.entries(OPTIONAL_ALIASES) as Array<
    [Exclude<ClientImportField, 'name' | 'tax_id'>, string[]]
  >) {
    if (aliases.some((alias) => aliasMatches(alias, headerKeys))) return field;
  }
  return null;
}

export function detectColumnMap(headers: string[]): {
  map: ClientImportColumnMap;
  ambiguous: boolean;
  missingRequired: boolean;
  collisions: ClientImportField[];
  collision_details: ClientImportColumnCollision[];
} {
  const map: ClientImportColumnMap = {};
  const claimed = new Map<ClientImportField, string[]>();
  for (const header of headers) {
    const field = fieldForHeader(header);
    if (!field) continue;
    const list = claimed.get(field) ?? [];
    list.push(header);
    claimed.set(field, list);
    if (list.length === 1) map[field] = header;
  }
  const collision_details: ClientImportColumnCollision[] = [];
  for (const [field, matched] of claimed) {
    if (matched.length > 1) collision_details.push({ field, headers: matched });
  }
  const collisions = collision_details.map((row) => row.field);
  const missingRequired = !map.name || !map.tax_id;
  return {
    map,
    ambiguous: collisions.length > 0 || missingRequired,
    missingRequired,
    collisions,
    collision_details,
  };
}

export function headersWithValues(headers: string[], rows: string[][]): Set<string> {
  const present = new Set<string>();
  headers.forEach((header, index) => {
    if (rows.some((row) => String(row[index] ?? '').replace(/\u00a0/g, ' ').trim())) {
      present.add(header);
    }
  });
  return present;
}

export function describeImportHeaders(
  headers: string[],
  rows: string[][] = [],
  columnMap?: ClientImportColumnMap | null,
): ClientImportHeaderRecognition {
  const detected = detectColumnMap(headers);
  const effective = columnMap ?? detected.map;
  const mappedHeaders = new Set(Object.values(effective).filter((header): header is string => Boolean(header)));
  const fieldByHeader = new Map<string, ClientImportField>();
  for (const field of CLIENT_IMPORT_FIELDS) {
    const header = effective[field];
    if (header) fieldByHeader.set(header, field);
  }
  const recognized: ClientImportHeaderRecognition['recognized'] = [];
  const unrecognized: string[] = [];
  for (const header of headers) {
    const field = fieldByHeader.get(header) ?? (mappedHeaders.has(header) ? fieldForHeader(header) : null);
    if (!field) {
      unrecognized.push(header);
      continue;
    }
    recognized.push({ header, field });
  }
  const valued = headersWithValues(headers, rows);
  const unmapped_with_values = headers.filter((header) => valued.has(header) && !mappedHeaders.has(header));
  const missing_required: Array<'name' | 'tax_id'> = [];
  if (!effective.name) missing_required.push('name');
  if (!effective.tax_id) missing_required.push('tax_id');
  return {
    recognized,
    unrecognized,
    collisions: detected.collision_details,
    missing_required,
    unmapped_with_values,
  };
}

export function applyColumnMap(
  headers: string[],
  rows: string[][],
  columnMap: ClientImportColumnMap,
): Record<string, string>[] {
  const indexByHeader = new Map(headers.map((header, index) => [header, index]));
  return rows.map((values) => {
    const row: Record<string, string> = {};
    for (const field of CLIENT_IMPORT_FIELDS) {
      const header = columnMap[field];
      if (!header) {
        row[field] = '';
        continue;
      }
      const index = indexByHeader.get(header);
      const raw = index == null ? '' : String(values[index] ?? '');
      row[field] = field === 'phone' ? preserveImportedPhone(raw) : raw.replace(/\u00a0/g, ' ').trim();
    }
    return row;
  });
}

export function userProvidedClientImportMap(userMap?: ClientImportColumnMap | null): boolean {
  return Boolean(String(userMap?.name ?? '').trim() && String(userMap?.tax_id ?? '').trim());
}

/** Keep user-chosen columns and still auto-map remaining recognized fields. */
export function resolveClientImportColumnMap(
  headers: string[],
  userMap?: ClientImportColumnMap | null,
): ClientImportColumnMap {
  const detected = detectColumnMap(headers).map;
  if (!userMap) return detected;
  const next: ClientImportColumnMap = {};
  const claimedHeaders = new Set<string>();
  for (const field of CLIENT_IMPORT_FIELDS) {
    const chosen = String(userMap[field] ?? '').trim();
    if (chosen && headers.includes(chosen) && !claimedHeaders.has(chosen)) {
      next[field] = chosen;
      claimedHeaders.add(chosen);
    }
  }
  for (const field of CLIENT_IMPORT_FIELDS) {
    if (next[field]) continue;
    const auto = detected[field];
    if (auto && !claimedHeaders.has(auto)) {
      next[field] = auto;
      claimedHeaders.add(auto);
    }
  }
  return next;
}

export function needsClientImportColumnMapping(
  headers: string[],
  rows: string[][],
  userMap?: ClientImportColumnMap | null,
): boolean {
  const resolved = resolveClientImportColumnMap(headers, userMap);
  if (!resolved.name || !resolved.tax_id) return true;
  const recognition = describeImportHeaders(headers, rows);
  const confirmed = userProvidedClientImportMap(userMap);
  const unresolvedCollisions = recognition.collisions.filter((collision) => !String(userMap?.[collision.field] ?? '').trim());
  if (unresolvedCollisions.length) return true;
  if (!confirmed && recognition.unmapped_with_values.length) return true;
  return false;
}

export function mapImportedBusinessType(
  raw: string,
): { ok: true; canonical: CanonicalClientImportBusinessType | null } | { ok: false } {
  const text = String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!text) return { ok: true, canonical: null };
  const canonical = headerMatchKeys(text)
    .map((key) => BUSINESS_TYPE_ALIAS_TO_CANONICAL[key])
    .find(Boolean);
  if (!canonical) return { ok: false };
  return { ok: true, canonical };
}

/** Keep +, leading zeros, and spacing. Recover a dropped Excel leading 0 on 9-digit IL mobiles. */
export function preserveImportedPhone(raw: string): string {
  const text = String(raw ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!text) return '';
  if (text.startsWith('+')) return text;
  const compact = text.replace(/[\s-]/g, '');
  if (/^5\d{8}$/.test(compact)) return `0${compact}`;
  return text;
}

export function coalesceImportedValue(incoming: string, existing: string | null | undefined): string | null {
  const next = String(incoming ?? '').trim();
  const prev = String(existing ?? '').trim();
  if (prev) return prev;
  return next || null;
}

export function preserveIdentifierText(value: string): string {
  return String(value ?? '').replace(/\u00a0/g, ' ').trim();
}

/** Persist blank tax IDs as NULL. Never invent a placeholder identifier. */
export function persistImportedTaxId(raw: string): string | null {
  const text = preserveIdentifierText(raw);
  return text || null;
}

export function formatExcelNumericIdentifier(value: number): string {
  if (!Number.isFinite(value)) return '';
  if (Number.isInteger(value)) return String(value);
  const asInt = Math.round(value);
  if (Math.abs(value - asInt) < 1e-9) return String(asInt);
  return value.toLocaleString('en-US', { useGrouping: false, maximumFractionDigits: 12 });
}

function compactIdentifier(raw: string): string {
  return preserveIdentifierText(raw).replace(/[\s-]/g, '');
}

/** Digit-only 8–9 char Israeli TZ/HP is a known type. Other shapes stay opaque text. */
export function israeliIdentifierDigits(raw: string): string | null {
  const compact = compactIdentifier(raw);
  if (!/^\d{8,9}$/.test(compact)) return null;
  return compact.padStart(9, '0');
}

export function taxIdDuplicateKey(raw: string): string {
  const text = preserveIdentifierText(raw);
  const digits = israeliIdentifierDigits(text);
  return digits ? `d:${digits}` : `t:${text}`;
}

/** Known IL 9-digit TZ/HP checksum. Other shapes stay opaque text. Leading zeros are kept as entered. */
export function validateImportedTaxId(raw: string): ClientImportIssueCode | null {
  const text = preserveIdentifierText(raw);
  if (!text) return 'TAX_ID_MISSING';
  const padded = israeliIdentifierDigits(text);
  if (!padded) return null;
  if (!isValidIsraeliTeudatZehutChecksum(padded)) return 'TAX_ID_INVALID_FORMAT';
  return null;
}

export function validateImportRow(row: Record<string, string>): ClientImportIssueCode[] {
  const issues: ClientImportIssueCode[] = [];
  if (!preserveIdentifierText(row.name ?? '')) issues.push('NAME_MISSING');
  const taxIssue = validateImportedTaxId(row.tax_id ?? '');
  if (taxIssue) issues.push(taxIssue);
  const email = (row.email ?? '').trim();
  if (email && !EMAIL_REGEX.test(email)) issues.push('INVALID_EMAIL');
  if (!mapImportedBusinessType(row.business_type ?? '').ok) issues.push('BUSINESS_TYPE_UNMAPPED');
  return issues;
}

/** Raw Excel/CSV value for an issue the UI must not swallow (unknown business type). */
export function importIssueSourceValue(
  row: Record<string, string>,
  issues: ClientImportIssueCode[],
): string | undefined {
  if (!issues.includes('BUSINESS_TYPE_UNMAPPED')) return undefined;
  const value = String(row.business_type ?? '')
    .replace(/\u00a0/g, ' ')
    .trim();
  return value || undefined;
}

export function fileDuplicateTaxIdIndices(rows: Record<string, string>[]): Set<number> {
  const first = new Map<string, number>();
  const dup = new Set<number>();
  rows.forEach((row, index) => {
    const tax = preserveIdentifierText(row.tax_id ?? '');
    if (!tax) return;
    const key = taxIdDuplicateKey(tax);
    const seen = first.get(key);
    if (seen == null) first.set(key, index);
    else dup.add(index);
  });
  return dup;
}

/** Every row that shares a tax ID with another row in the same file, including the first copy. */
export function fileDuplicateTaxIdGroupIndices(rows: Record<string, string>[]): Set<number> {
  const groups = new Map<string, number[]>();
  rows.forEach((row, index) => {
    const tax = preserveIdentifierText(row.tax_id ?? '');
    if (!tax) return;
    const key = taxIdDuplicateKey(tax);
    const list = groups.get(key) ?? [];
    list.push(index);
    groups.set(key, list);
  });
  const dup = new Set<number>();
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    for (const index of list) dup.add(index);
  }
  return dup;
}

export function clientImportTemplateLocale(locale: string): 'he' | 'en' {
  return locale === 'he' ? 'he' : 'en';
}

export function templateHeaders(locale: string): string[] {
  const lang = clientImportTemplateLocale(locale);
  return CLIENT_IMPORT_TEMPLATE_COLUMNS.map((column) => column[lang]);
}

export function clientImportExampleFilename(locale: string): string {
  return clientImportTemplateLocale(locale) === 'he'
    ? 'NodexPro_Clients_Example_HE.xlsx'
    : 'NodexPro_Clients_Example_EN.xlsx';
}

export function clientImportExampleRow(locale: string): string[] {
  const lang = clientImportTemplateLocale(locale);
  const demo = CLIENT_IMPORT_EXAMPLE_VALUES;
  return CLIENT_IMPORT_TEMPLATE_COLUMNS.map((column) => {
    switch (column.field) {
      case 'name':
        return demo.name;
      case 'tax_id':
        return demo.tax_id;
      case 'business_type':
        return lang === 'he' ? demo.business_type_he : demo.business_type_en;
      case 'email':
        return demo.email;
      case 'phone':
        return demo.phone;
      default:
        return '';
    }
  });
}

export function clientImportExampleModel(locale: string): {
  locale: 'he' | 'en';
  rtl: boolean;
  filename: string;
  columns: Array<{ field: ClientImportTemplateField; label: string; value: string }>;
} {
  const lang = clientImportTemplateLocale(locale);
  const headers = templateHeaders(lang);
  const values = clientImportExampleRow(lang);
  return {
    locale: lang,
    rtl: lang === 'he',
    filename: clientImportExampleFilename(lang),
    columns: CLIENT_IMPORT_TEMPLATE_COLUMNS.map((column, index) => ({
      field: column.field,
      label: headers[index],
      value: values[index] ?? '',
    })),
  };
}

export function parseCsvGrid(csv: string): ParsedImportGrid {
  const text = stripBom(csv);
  const lines: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (inQuotes && text[i + 1] === '"') {
        current += '"';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (c === '\n' || c === '\r')) {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      lines.push(current);
      current = '';
      continue;
    }
    current += c;
  }
  if (current.length) lines.push(current);
  const headers = parseCsvLine(lines[0] ?? '');
  const rows: string[][] = [];
  const excel_rows: number[] = [];
  let skipped_blank_count = 0;
  let lastNonEmpty = lines.length - 1;
  while (lastNonEmpty > 0 && !String(lines[lastNonEmpty] ?? '').trim()) lastNonEmpty -= 1;
  for (let i = 1; i <= lastNonEmpty; i++) {
    if (!lines[i].trim()) {
      skipped_blank_count += 1;
      continue;
    }
    rows.push(parseCsvLine(lines[i]));
    excel_rows.push(i + 1);
  }
  return { headers, rows, excel_rows, skipped_blank_count, header_excel_row: 1 };
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && c === ',') {
      out.push(current.trim());
      current = '';
      continue;
    }
    current += c;
  }
  out.push(current.trim());
  return out;
}

export function csvFromGrid(headers: string[], rows: string[][]): string {
  const escape = (value: string): string => {
    if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
    return value;
  };
  return [`\uFEFF${headers.map(escape).join(',')}`, ...rows.map((row) => row.map(escape).join(','))].join('\r\n');
}
