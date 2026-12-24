/**
 * Client Operations search suggestions — presentation only.
 *
 * The authorized client set is the registry aggregate already on screen
 * (period, workspace and active filters). This does not query another client
 * source and does not decide visibility. Confirming a suggestion scrolls to
 * that row; it must not replace or filter the painted aggregate.
 */

export type ClientOperationsSearchSuggestionSource = {
  client_id: string;
  client_name: string | null;
  tax_id?: string | null;
  cells?: Record<string, string> | null;
};

export type ClientOperationsSearchSuggestion = {
  client_id: string;
  client_name: string;
  identifier: string | null;
  /** Display token for the search field after confirm. */
  query: string;
};

export function normalizeClientOperationsSearchText(value: string | null | undefined): string {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase();
}

/** Compare-only. Same leading-zero-insensitive tax-id match as registry post-filter. */
export function clientOperationsTaxIdMatchesSearchQuery(taxId: string | null | undefined, query: string): boolean {
  const hay = String(taxId ?? '').toLowerCase();
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return false;
  if (hay.includes(q)) return true;
  const hayDigits = hay.replace(/\D/g, '');
  const qDigits = q.replace(/\D/g, '');
  if (!hayDigits || !qDigits) return false;
  if (hayDigits.includes(qDigits)) return true;
  const strip = (digits: string) => digits.replace(/^0+/, '') || '0';
  return strip(hayDigits).includes(strip(qDigits));
}

export type ClientOperationsSearchIndexEntry = {
  client_id: string;
  client_name: string;
  tax_id: string;
  nameNorm: string;
  taxNorm: string;
  cellNorms: Array<{ raw: string; norm: string }>;
};

/** In-memory presentation index. Rebuild when the painted aggregate changes. */
export function buildClientOperationsSearchIndex(
  rows: readonly ClientOperationsSearchSuggestionSource[],
): ClientOperationsSearchIndexEntry[] {
  return rows.map((row) => {
    const name = String(row.client_name ?? '').trim();
    const taxId = String(row.tax_id ?? '').trim();
    const cellNorms: Array<{ raw: string; norm: string }> = [];
    if (row.cells) {
      for (const [key, value] of Object.entries(row.cells)) {
        if (key === 'client_name' || !value) continue;
        cellNorms.push({ raw: value, norm: normalizeClientOperationsSearchText(value) });
      }
    }
    return {
      client_id: row.client_id,
      client_name: name,
      tax_id: taxId,
      nameNorm: normalizeClientOperationsSearchText(name),
      taxNorm: normalizeClientOperationsSearchText(taxId),
      cellNorms,
    };
  });
}

export function matchClientOperationsRegistrySuggestionsFromIndex(
  index: readonly ClientOperationsSearchIndexEntry[],
  rawQuery: string,
): ClientOperationsSearchSuggestion[] {
  const q = normalizeClientOperationsSearchText(rawQuery);
  if (!q) return [];
  const out: ClientOperationsSearchSuggestion[] = [];
  for (const row of index) {
    if (!row.client_id) continue;
    const nameHit = row.nameNorm.includes(q);
    const cellHit = row.cellNorms.find((cell) => cell.norm.includes(q))?.raw ?? null;
    const taxHit =
      !nameHit &&
      !cellHit &&
      (row.taxNorm.includes(q) || clientOperationsTaxIdMatchesSearchQuery(row.tax_id, q));
    if (!nameHit && !cellHit && !taxHit) continue;
    const identifier = cellHit || (taxHit ? row.tax_id : row.tax_id && row.tax_id !== row.client_name ? row.tax_id : null);
    const query = row.client_name || cellHit || (taxHit ? row.tax_id : '');
    out.push({
      client_id: row.client_id,
      client_name: row.client_name || identifier || row.client_id,
      identifier: identifier && identifier !== (row.client_name || row.client_id) ? identifier : null,
      query,
    });
  }
  return out;
}

/** Case-insensitive suggestions from the current aggregate. Empty query yields none. */
export function matchClientOperationsRegistrySuggestions(
  rows: readonly ClientOperationsSearchSuggestionSource[],
  rawQuery: string,
): ClientOperationsSearchSuggestion[] {
  return matchClientOperationsRegistrySuggestionsFromIndex(buildClientOperationsSearchIndex(rows), rawQuery);
}

/** Arrow keys. -1 means no highlighted suggestion (Enter confirms the typed text). */
export function moveClientOperationsSearchSuggestionIndex(
  current: number,
  delta: 1 | -1,
  length: number,
): number {
  if (length <= 0) return -1;
  if (delta === 1) return current >= length - 1 ? length - 1 : current + 1;
  return current <= 0 ? -1 : current - 1;
}
