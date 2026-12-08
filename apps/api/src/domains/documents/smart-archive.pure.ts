/**
 * Smart Archive — query normalization, ranking, snippets, and copy.
 * Search never mutates source document or client values.
 */

export const SMART_ARCHIVE_QUERY_MAX_LENGTH = 200;
export const SMART_ARCHIVE_PAGE_SIZE = 20;
export const SMART_ARCHIVE_SUGGESTION_LIMIT = 8;
export const SMART_ARCHIVE_SNIPPET_RADIUS = 56;

export type SmartArchiveLocale = 'he' | 'en' | 'ru';
export type SmartArchiveScopeCode = 'office' | 'assigned' | 'permissions';
export type SmartArchiveEmptyCode = 'none_full' | 'none_restricted' | 'none_client_documents_forbidden';
export type SmartArchiveContentStatus = 'none' | 'extracted' | 'pending_ocr' | 'skipped_unscanned' | 'failed';

const GERESH = '\u05F3';
const GERSHAYIM = '\u05F4';
const HEBREW_MAQAM = '\u05C3';

const SCOPE_LABELS: Record<SmartArchiveScopeCode, Record<SmartArchiveLocale, string>> = {
  office: {
    he: 'החיפוש מתבצע בכל ארכיון המשרד',
    en: 'Searching the entire office archive',
    ru: 'Поиск по всему архиву офиса',
  },
  assigned: {
    he: 'החיפוש מוגבל ללקוחות שבטיפולך',
    en: 'Search is limited to your assigned clients',
    ru: 'Поиск ограничен назначенными вам клиентами',
  },
  permissions: {
    he: 'החיפוש מתבצע בהתאם להרשאות הגישה שלך',
    en: 'Search is limited to your access permissions',
    ru: 'Поиск осуществляется в пределах ваших прав доступа',
  },
};

const EMPTY_LABELS: Record<SmartArchiveEmptyCode, Record<SmartArchiveLocale, string>> = {
  none_full: {
    he: 'לא נמצאו מסמכים התואמים לחיפוש שלך',
    en: 'No documents match your search',
    ru: 'Документы, соответствующие вашему запросу, не найдены',
  },
  none_restricted: {
    he: 'לא נמצאו מסמכים במסגרת הרשאות הגישה שלך',
    en: 'No documents were found within your access permissions',
    ru: 'В пределах ваших прав доступа документы не найдены',
  },
  none_client_documents_forbidden: {
    he: 'אין לך הרשאה לצפות במסמכי לקוח זה',
    en: "You do not have permission to view this client's documents",
    ru: 'У вас нет разрешения на просмотр документов этого клиента',
  },
};

export function parseSmartArchiveLocale(raw: unknown): SmartArchiveLocale {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'he' || value === 'ru') return value;
  return 'en';
}

export function smartArchiveScopeLabel(code: SmartArchiveScopeCode, locale: SmartArchiveLocale): string {
  return SCOPE_LABELS[code][locale];
}

export function smartArchiveEmptyLabel(code: SmartArchiveEmptyCode, locale: SmartArchiveLocale): string {
  return EMPTY_LABELS[code][locale];
}

export function resolveSmartArchiveScopeCode(input: {
  roleCode: string | null | undefined;
  scopeKind: 'OFFICE' | 'MEMBER_ALL' | 'ASSIGNED_TO_SELF' | string;
  hasDocumentsRead: boolean;
}): SmartArchiveScopeCode {
  if (!input.hasDocumentsRead) return 'permissions';
  const role = String(input.roleCode ?? '').trim().toLowerCase();
  if (role === 'owner' || input.scopeKind === 'OFFICE') return 'office';
  if (input.scopeKind === 'ASSIGNED_TO_SELF') return 'assigned';
  return 'permissions';
}

export function resolveSmartArchiveEmptyCode(input: {
  resultCount: number;
  scopeCode: SmartArchiveScopeCode;
  clientFilterVisible: boolean;
  canSearchClientDocuments: boolean;
}): SmartArchiveEmptyCode | null {
  if (input.resultCount > 0) return null;
  if (input.clientFilterVisible && !input.canSearchClientDocuments) {
    return 'none_client_documents_forbidden';
  }
  if (input.scopeCode === 'office') return 'none_full';
  return 'none_restricted';
}

export function stripSmartArchiveQuery(raw: unknown): string {
  return String(raw ?? '').replace(/\u0000/g, '').slice(0, SMART_ARCHIVE_QUERY_MAX_LENGTH);
}

export function normalizeSmartArchiveText(raw: unknown): string {
  let text = String(raw ?? '');
  text = text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ');
  text = text.replace(new RegExp(`[${GERESH}${GERSHAYIM}${HEBREW_MAQAM}“”„‟«»‹›'"\`´]`, 'g'), '');
  text = text.replace(/[־–—−]/g, ' ');
  text = text.replace(/[.,;:!?()[\]{}|/\\]+/g, ' ');
  text = text.replace(/\s+/g, ' ').trim().toLowerCase();
  return text;
}

export function digitsOnly(raw: unknown): string {
  return String(raw ?? '').replace(/\D+/g, '');
}

export function stripLeadingZeros(digits: string): string {
  const stripped = digits.replace(/^0+/, '');
  return stripped || (digits ? '0' : '');
}

const PERIOD_DOT = /\b(0?[1-9]|1[0-2])[./\-](\d{2}|\d{4})\b/;
const PERIOD_ISO = /\b(20\d{2}|19\d{2})[./\-](0?[1-9]|1[0-2])\b/;
const YEAR_TOKEN = /\b(20\d{2}|19\d{2})\b/;

export type SmartArchiveParsedQuery = {
  raw: string;
  normalized: string;
  tokens: string[];
  compactTokens: string[];
  digitTokens: string[];
  periodKeys: string[];
  years: number[];
  exactIdentifier: string | null;
};

export function compactSmartArchiveText(raw: unknown): string {
  return normalizeSmartArchiveText(raw).replace(/\s+/g, '');
}

export function compactSmartArchiveTokens(tokens: string[]): string[] {
  const compactAll = compactSmartArchiveText(tokens.join(' '));
  const pairs: string[] = [];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const joined = `${tokens[i]}${tokens[i + 1]}`;
    if (joined.length >= 4) pairs.push(joined);
  }
  return [...new Set([compactAll, ...pairs].filter((token) => token.length >= 4))];
}

function expandHebrewSynonyms(token: string): string[] {
  const map: Record<string, string[]> = {
    מעמ: ['מע"מ', 'מע״מ', 'vat', 'maam'],
    vat: ['מעמ', 'מע"מ'],
    דוח: ['דו"ח', 'דו״ח', 'report'],
    שנתי: ['annual', 'yearly'],
    הצהרת: ['declaration'],
    הון: ['capital'],
    טופס: ['form'],
    אישור: ['confirmation', 'certificate'],
    תשלום: ['payment'],
  };
  const extra = map[token];
  return extra ? [token, ...extra.map((item) => normalizeSmartArchiveText(item)).filter(Boolean)] : [token];
}

function periodKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}`;
}

function collectPeriods(text: string): { periodKeys: string[]; years: number[] } {
  const periodKeys = new Set<string>();
  const years = new Set<number>();
  const nowYear = new Date().getUTCFullYear();
  let match: RegExpExecArray | null;
  const dot = new RegExp(PERIOD_DOT, 'g');
  while ((match = dot.exec(text))) {
    const month = Number(match[1]);
    let year = Number(match[2]);
    if (year < 100) year += year >= 90 ? 1900 : 2000;
    if (year > nowYear + 2 && year >= 2000 && String(match[2]).length === 2) {
      year = 2000 + (year % 100);
    }
    periodKeys.add(periodKey(year, month));
    periodKeys.add(`${String(month).padStart(2, '0')}.${String(year).slice(-2)}`);
    periodKeys.add(`${month}/${year}`);
    years.add(year);
  }
  const iso = new RegExp(PERIOD_ISO, 'g');
  while ((match = iso.exec(text))) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    periodKeys.add(periodKey(year, month));
    years.add(year);
  }
  const yearRe = new RegExp(YEAR_TOKEN, 'g');
  while ((match = yearRe.exec(text))) {
    years.add(Number(match[1]));
  }
  return { periodKeys: [...periodKeys], years: [...years] };
}

export function parseSmartArchiveQuery(raw: unknown): SmartArchiveParsedQuery {
  const sliced = stripSmartArchiveQuery(raw);
  const normalized = normalizeSmartArchiveText(sliced);
  const { periodKeys, years } = collectPeriods(sliced.replace(/-/g, '.'));
  const baseTokens = normalized.split(' ').filter((token) => token.length > 0);
  const tokens = [...new Set(baseTokens.flatMap(expandHebrewSynonyms).filter((token) => token.length > 0))];
  const compactTokens = compactSmartArchiveTokens(tokens);
  const searchTokens = [...new Set([...tokens, ...compactTokens])];
  const digitTokens = [...new Set(
    [digitsOnly(sliced), ...searchTokens.map(digitsOnly)]
      .filter((d) => d.length >= 2)
      .flatMap((d) => [d, stripLeadingZeros(d)].filter((item) => item.length >= 2)),
  )];
  const exactIdentifier = digitTokens.find((d) => d.length >= 8) ?? null;
  return {
    raw: sliced,
    normalized,
    tokens: searchTokens,
    compactTokens,
    digitTokens,
    periodKeys,
    years,
    exactIdentifier,
  };
}

export function assertSmartArchiveQueryLength(raw: unknown): string {
  const text = String(raw ?? '');
  if (text.length > SMART_ARCHIVE_QUERY_MAX_LENGTH) {
    throw Object.assign(new Error('Search query is too long'), { code: 'QUERY_TOO_LONG' });
  }
  return stripSmartArchiveQuery(text);
}

export type SmartArchiveMatchInput = {
  clientName: string | null | undefined;
  legalName: string | null | undefined;
  taxId: string | null | undefined;
  title: string | null | undefined;
  documentType: string | null | undefined;
  documentCode: string | null | undefined;
  folderName: string | null | undefined;
  periodKey: string | null | undefined;
  year: number | null | undefined;
  fileName: string | null | undefined;
  contentText: string | null | undefined;
};

export function buildSmartArchiveSearchBlob(input: SmartArchiveMatchInput): string {
  const yearText = input.year != null ? String(input.year) : '';
  return normalizeSmartArchiveText(
    [
      input.clientName,
      input.legalName,
      input.taxId,
      digitsOnly(input.taxId),
      stripLeadingZeros(digitsOnly(input.taxId)),
      input.title,
      input.documentType,
      input.documentCode,
      input.folderName,
      input.periodKey,
      yearText,
      input.fileName,
    ]
      .filter(Boolean)
      .join(' '),
  );
}

function haystackHasNeedle(haystack: string, compactHaystack: string, needle: string): boolean {
  if (!needle) return false;
  if (haystack.includes(needle)) return true;
  const compactNeedle = compactSmartArchiveText(needle);
  return compactNeedle.length >= 2 && compactHaystack.includes(compactNeedle);
}

export function scoreSmartArchiveMatch(query: SmartArchiveParsedQuery, input: SmartArchiveMatchInput): number {
  if (!query.normalized && !query.digitTokens.length && !query.periodKeys.length) return 0;
  const blob = buildSmartArchiveSearchBlob(input);
  const content = normalizeSmartArchiveText(input.contentText ?? '');
  const compactBlob = compactSmartArchiveText(blob);
  const compactContent = compactSmartArchiveText(content);
  const taxDigits = digitsOnly(input.taxId);
  const taxStripped = stripLeadingZeros(taxDigits);
  let score = 0;
  if (query.exactIdentifier && (taxDigits === query.exactIdentifier || taxStripped === query.exactIdentifier)) {
    score += 100;
  } else if (query.digitTokens.some((d) => taxDigits.includes(d) || taxStripped.includes(d))) {
    score += 90;
  }
  const name = normalizeSmartArchiveText([input.clientName, input.legalName].filter(Boolean).join(' '));
  if (query.tokens.length && name && query.tokens.every((token) => !/\d/.test(token) ? name.includes(token) : true)) {
    const nameTokens = query.tokens.filter((token) => !/^\d+$/.test(token));
    if (nameTokens.length && nameTokens.every((token) => name.includes(token))) score += 80;
  }
  const title = normalizeSmartArchiveText([input.title, input.fileName].filter(Boolean).join(' '));
  if (query.tokens.some((token) => title.includes(token) || compactSmartArchiveText(title).includes(compactSmartArchiveText(token)))) {
    score += 60;
  }
  const period = normalizeSmartArchiveText([input.periodKey, input.documentType, input.folderName].filter(Boolean).join(' '));
  if (query.periodKeys.some((key) => period.includes(normalizeSmartArchiveText(key)) || blob.includes(normalizeSmartArchiveText(key)))) {
    score += 50;
  }
  if (query.years.some((year) => input.year === year || blob.includes(String(year)))) score += 20;
  const allNeedles = [...query.tokens, ...query.digitTokens.map((d) => d.toLowerCase())];
  if (allNeedles.length && allNeedles.every((token) => haystackHasNeedle(blob, compactBlob, token) || haystackHasNeedle(content, compactContent, token))) {
    score += 25;
  } else if (allNeedles.some((token) => haystackHasNeedle(blob, compactBlob, token))) {
    score += 15;
  }
  if (query.tokens.some((token) => haystackHasNeedle(content, compactContent, token))) score += 10;
  const contentDigits = digitsOnly(input.contentText ?? '');
  if (query.digitTokens.some((d) => content.includes(d) || contentDigits.includes(d) || compactContent.includes(d))) score += 40;
  return score;
}

export function documentMatchesSmartArchiveQuery(query: SmartArchiveParsedQuery, input: SmartArchiveMatchInput): boolean {
  if (!query.normalized && !query.digitTokens.length) return true;
  return scoreSmartArchiveMatch(query, input) > 0;
}

export type SmartArchiveSnippetPart = { text: string; highlight: boolean };
export type SmartArchiveSnippet = { parts: SmartArchiveSnippetPart[]; page_number: number | null };

function escapeSnippetText(text: string): string {
  return text.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function indexInOriginalFromCompact(original: string, compactIndex: number): number {
  let compact = 0;
  for (let i = 0; i < original.length; i += 1) {
    if (/[\s־–—−-]/.test(original[i] ?? '')) continue;
    if (compact === compactIndex) return i;
    compact += 1;
  }
  return 0;
}

function pageNumberAtIndex(content: string, hitIndex: number): number | null {
  const before = content.slice(0, Math.max(0, hitIndex));
  const marks = [...before.matchAll(/\f(\d+)\n/g)];
  if (!marks.length) return null;
  const value = Number(marks[marks.length - 1][1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function buildSmartArchiveSnippet(
  content: string | null | undefined,
  query: SmartArchiveParsedQuery,
): SmartArchiveSnippet | null {
  const original = String(content ?? '');
  if (!original.trim() || (!query.tokens.length && !query.digitTokens.length)) return null;
  const needles = [...query.tokens, ...query.digitTokens].filter((token) => token.length >= 2);
  const lowerOriginal = original.toLowerCase();
  let originalHit = -1;
  let hitLen = 0;
  for (const needle of needles) {
    const at = lowerOriginal.indexOf(needle.toLowerCase());
    if (at >= 0) {
      originalHit = at;
      hitLen = needle.length;
      break;
    }
  }
  if (originalHit < 0) {
    const compactOriginal = lowerOriginal.replace(/[\s־–—−-]+/g, '');
    for (const needle of needles) {
      const compactNeedle = compactSmartArchiveText(needle);
      if (compactNeedle.length < 2) continue;
      const compactAt = compactOriginal.indexOf(compactNeedle);
      if (compactAt >= 0) {
        originalHit = indexInOriginalFromCompact(lowerOriginal, compactAt);
        hitLen = Math.max(needle.length, compactNeedle.length);
        break;
      }
    }
  }
  if (originalHit < 0) return null;
  const page_number = pageNumberAtIndex(original, originalHit);
  const display = original.replace(/\f\d+\n/g, '');
  const removedBefore = (original.slice(0, originalHit).match(/\f\d+\n/g) ?? []).reduce((sum, mark) => sum + mark.length, 0);
  const hit = Math.max(0, originalHit - removedBefore);
  const source = escapeSnippetText(display);
  const start = Math.max(0, hit - SMART_ARCHIVE_SNIPPET_RADIUS);
  const end = Math.min(source.length, hit + hitLen + SMART_ARCHIVE_SNIPPET_RADIUS);
  const slice = source.slice(start, end);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  const localHit = hit - start;
  const parts: SmartArchiveSnippetPart[] = [];
  if (prefix) parts.push({ text: prefix, highlight: false });
  if (localHit > 0) parts.push({ text: slice.slice(0, localHit), highlight: false });
  parts.push({ text: slice.slice(localHit, localHit + hitLen), highlight: true });
  if (localHit + hitLen < slice.length) parts.push({ text: slice.slice(localHit + hitLen), highlight: false });
  if (suffix) parts.push({ text: suffix, highlight: false });
  return { parts: parts.filter((part) => part.text.length > 0), page_number };
}

export function highlightTitle(title: string, query: SmartArchiveParsedQuery): SmartArchiveSnippetPart[] {
  const source = escapeSnippetText(title);
  if (!source) return [];
  if (!query.tokens.length) return [{ text: source, highlight: false }];
  const lower = source.toLowerCase();
  const parts: SmartArchiveSnippetPart[] = [];
  let cursor = 0;
  while (cursor < source.length) {
    let best = -1;
    let bestLen = 0;
    for (const token of query.tokens) {
      const at = lower.indexOf(token, cursor);
      if (at >= 0 && (best < 0 || at < best || (at === best && token.length > bestLen))) {
        best = at;
        bestLen = token.length;
      }
    }
    if (best < 0) {
      parts.push({ text: source.slice(cursor), highlight: false });
      break;
    }
    if (best > cursor) parts.push({ text: source.slice(cursor, best), highlight: false });
    parts.push({ text: source.slice(best, best + bestLen), highlight: true });
    cursor = best + bestLen;
  }
  return parts.filter((part) => part.text.length > 0);
}

export function parseSmartArchivePage(raw: unknown): { page: number; offset: number; limit: number } {
  const page = Math.max(1, Math.min(500, Number.parseInt(String(raw ?? '1'), 10) || 1));
  return { page, offset: (page - 1) * SMART_ARCHIVE_PAGE_SIZE, limit: SMART_ARCHIVE_PAGE_SIZE };
}

export function isDownloadableScanStatus(scanStatus: string | null | undefined, scanRequired: boolean): boolean {
  const status = String(scanStatus ?? '');
  if (status === 'blocked' || status === 'quarantined' || status === 'pending' || status === 'unavailable') {
    return false;
  }
  if (scanRequired) return status === 'clean';
  return status === 'clean' || status === 'not_configured' || status === '';
}

export function smartArchiveFileKind(mimeType: string | null | undefined, fileName: string | null | undefined): string {
  const mime = String(mimeType ?? '').toLowerCase();
  const name = String(fileName ?? '').toLowerCase();
  if (mime.includes('pdf') || name.endsWith('.pdf')) return 'pdf';
  if (mime.startsWith('image/') || /\.(png|jpe?g|gif|webp|tif|bmp)$/.test(name)) return 'image';
  if (mime.includes('word') || /\.(docx?|rtf)$/.test(name)) return 'word';
  if (mime.includes('excel') || /\.(xlsx?|csv)$/.test(name)) return 'sheet';
  return 'file';
}

export function escapeSmartArchiveLike(token: string): string {
  return token.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

export function uniqueByDocumentKey<T extends { result_key: string }>(rows: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of rows) {
    if (seen.has(row.result_key)) continue;
    seen.add(row.result_key);
    out.push(row);
  }
  return out;
}
