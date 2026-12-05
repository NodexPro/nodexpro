/**
 * Print preview HTML from a ready Client Operations report aggregate.
 * No date, overdue, or checklist meaning — render only.
 */

export type ClientOperationsPrintableReportAggregate = {
  report_type: 'annual_to_handle' | 'capital_to_handle' | 'submitted';
  working_year: number;
  locale: string;
  dir: 'rtl' | 'ltr';
  organization: { display_name: string };
  title: string;
  working_year_label: string;
  generated_on_label: string;
  records_label: string;
  empty_text: string;
  print_label: string;
  save_pdf_label: string;
  close_label: string;
  limitations: Array<{ code: string; message: string }>;
  layout: 'handle_table' | 'split_submitted';
  handle: {
    columns: Array<{ key: string; label: string }>;
    rows: Array<{
      row_id: string;
      client_name: string;
      tax_id: string;
      due_date_display: string;
      days_remaining: number;
      days_remaining_display: string;
      overdue: boolean;
      missing_documents: { kind?: 'unknown' | 'none' | 'list'; text: string; names?: string[] };
    }>;
    row_count: number;
  } | null;
  submitted: {
    annual: {
      title: string;
      columns: Array<{ key: string; label: string }>;
      rows: Array<{
        row_id: string;
        identity_display: string;
        submitted_on_display: string;
        tax_year_display: string | null;
        filing_tab_display: string;
      }>;
      row_count: number;
    };
    capital: {
      title: string;
      columns: Array<{ key: string; label: string }>;
      rows: Array<{
        row_id: string;
        identity_display: string;
        submitted_on_display: string;
        filing_tab_display: string;
      }>;
      row_count: number;
    };
  } | null;
};

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const PRINT_CSS = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  html, body { margin: 0; background: #fff; color: #000; }
  body { font-family: "Segoe UI", Arial, sans-serif; font-size: 11px; }
  .nx-co-report-preview__toolbar {
    position: sticky; top: 0; z-index: 2;
    display: flex; gap: 8px; justify-content: center; align-items: center;
    padding: 10px 12px; background: #f4f6f8; border-bottom: 1px solid #cfd6de;
  }
  .nx-co-report-preview__toolbar button {
    min-width: 96px; padding: 8px 20px; font-size: 14px; font-weight: 600;
    line-height: 1.2; border-radius: 6px; border: 1px solid #9aa7b5;
    background: #fff; color: #123756; cursor: pointer;
  }
  .nx-co-report-preview__page { padding: 12px 16px 20px; }
  .nx-co-report-preview__masthead { margin-bottom: 8px; }
  .nx-co-report-preview__title { font-size: 16px; font-weight: 700; margin: 0 0 4px; }
  .nx-co-report-preview__meta { margin: 0; font-size: 11px; }
  .nx-co-report-preview__limit { margin: 6px 0 8px; font-size: 10px; }
  table.nx-co-report-preview__table {
    width: 100%; border-collapse: collapse; table-layout: fixed;
  }
  table.nx-co-report-preview__table th,
  table.nx-co-report-preview__table td {
    border: 1px solid #000; padding: 2px 5px; vertical-align: top;
    text-align: start; font-size: 10px; line-height: 1.2;
    unicode-bidi: isolate;
  }
  table.nx-co-report-preview__table thead th {
    background: #fff; font-weight: 700;
  }
  col.nx-co-report-col--client_name { width: 12%; }
  col.nx-co-report-col--tax_id { width: 10ch; }
  col.nx-co-report-col--due_date { width: 12ch; }
  col.nx-co-report-col--days_remaining { width: 18ch; }
  col.nx-co-report-col--missing_documents { width: auto; }
  td.nx-co-report-cell--tax_id,
  td.nx-co-report-cell--due_date,
  td.nx-co-report-cell--days_remaining {
    white-space: nowrap;
    overflow-wrap: normal;
    word-break: keep-all;
  }
  td.nx-co-report-cell--client_name {
    overflow-wrap: normal;
    word-break: keep-all;
    white-space: nowrap;
  }
  td.nx-co-report-cell--missing_documents {
    overflow-wrap: break-word;
    word-break: normal;
    white-space: normal;
  }
  tr.nx-co-report-preview__row { page-break-inside: avoid; break-inside: avoid; }
  td.is-overdue { color: #c1121f; font-weight: 700; }
  .nx-co-report-preview__docs-list {
    margin: 0; padding: 0; list-style: none;
    display: grid; grid-template-columns: 1fr 1fr;
    column-gap: 8px; row-gap: 1px; align-items: start;
  }
  .nx-co-report-preview__docs-list li {
    break-inside: avoid; page-break-inside: avoid;
    padding: 0; line-height: 1.15; font-size: 10px;
    min-width: 0;
  }
  .nx-co-report-preview__split { display: flex; gap: 10px; align-items: flex-start; }
  .nx-co-report-preview__split > section { flex: 1 1 50%; min-width: 0; }
  .nx-co-report-preview__section-title { font-size: 13px; font-weight: 700; margin: 0 0 6px; }
  .nx-co-report-preview__empty { padding: 12px 0; }
  .nx-co-report-preview__loading {
    min-height: 40vh; display: flex; flex-direction: column;
    align-items: center; justify-content: center; gap: 10px;
  }
  .nx-co-report-preview__spinner {
    width: 22px; height: 22px; border: 2px solid #cfd6de;
    border-top-color: #123756; border-radius: 50%;
    animation: nx-co-report-spin 0.8s linear infinite;
  }
  @keyframes nx-co-report-spin { to { transform: rotate(360deg); } }
  @page { size: A4 landscape; margin: 10mm 8mm 12mm; }
  @media print {
    .nx-co-report-preview__toolbar { display: none !important; }
    html, body { background: #fff; }
    thead { display: table-header-group; }
    tfoot { display: table-footer-group; }
  }
`;

function missingDocumentsCell(row: {
  missing_documents: { kind?: 'unknown' | 'none' | 'list'; text: string; names?: string[] };
}): string {
  const missing = row.missing_documents;
  const names = Array.isArray(missing.names) ? missing.names.map((name) => String(name ?? '').trim()).filter(Boolean) : [];
  if (missing.kind === 'list' && names.length) {
    const items = names
      .map((name) => `<li>&#8226;&nbsp;${escapeHtml(name)}</li>`)
      .join('');
    return `<ul class="nx-co-report-preview__docs-list">${items}</ul>`;
  }
  return escapeHtml(missing.text);
}

function handleTable(report: ClientOperationsPrintableReportAggregate): string {
  const handle = report.handle;
  if (!handle) return `<p class="nx-co-report-preview__empty">${escapeHtml(report.empty_text)}</p>`;
  if (!handle.rows.length) {
    return `<p class="nx-co-report-preview__empty">${escapeHtml(report.empty_text)}</p>`;
  }
  const colgroup = handle.columns
    .map((column) => `<col class="nx-co-report-col--${escapeHtml(column.key)}" />`)
    .join('');
  const headers = handle.columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('');
  const rows = handle.rows
    .map((row) => {
      const daysClass = row.overdue ? ' is-overdue' : '';
      return `<tr class="nx-co-report-preview__row"><td class="nx-co-report-cell--client_name">${escapeHtml(row.client_name)}</td><td class="nx-co-report-cell--tax_id"><span dir="ltr">${escapeHtml(row.tax_id)}</span></td><td class="nx-co-report-cell--due_date"><span dir="ltr">${escapeHtml(row.due_date_display)}</span></td><td class="nx-co-report-cell--days_remaining${daysClass}">${escapeHtml(row.days_remaining_display)}</td><td class="nx-co-report-cell--missing_documents">${missingDocumentsCell(row)}</td></tr>`;
    })
    .join('');
  return `<table class="nx-co-report-preview__table"><colgroup>${colgroup}</colgroup><thead><tr>${headers}</tr></thead><tbody>${rows}</tbody></table>`;
}

function submittedSection(
  title: string,
  columns: Array<{ label: string }>,
  rows: string,
  emptyText: string,
  hasRows: boolean,
): string {
  const headers = columns.map((column) => `<th>${escapeHtml(column.label)}</th>`).join('');
  const body = hasRows
    ? rows
    : `<tr class="nx-co-report-preview__row"><td colspan="${columns.length}">${escapeHtml(emptyText)}</td></tr>`;
  return `<section><h2 class="nx-co-report-preview__section-title">${escapeHtml(title)}</h2><table class="nx-co-report-preview__table"><thead><tr>${headers}</tr></thead><tbody>${body}</tbody></table></section>`;
}

function submittedTables(report: ClientOperationsPrintableReportAggregate): string {
  const submitted = report.submitted;
  if (!submitted) return `<p class="nx-co-report-preview__empty">${escapeHtml(report.empty_text)}</p>`;
  const annualRows = submitted.annual.rows
    .map((row) => {
      const second = row.tax_year_display
        ? `${row.submitted_on_display} · ${row.tax_year_display}`
        : row.submitted_on_display;
      return `<tr class="nx-co-report-preview__row"><td>${escapeHtml(row.identity_display)}</td><td><span dir="ltr">${escapeHtml(second)}</span></td><td><span dir="ltr">${escapeHtml(row.filing_tab_display)}</span></td></tr>`;
    })
    .join('');
  const capitalRows = submitted.capital.rows
    .map(
      (row) =>
        `<tr class="nx-co-report-preview__row"><td>${escapeHtml(row.identity_display)}</td><td><span dir="ltr">${escapeHtml(row.submitted_on_display)}</span></td><td>${escapeHtml(row.filing_tab_display)}</td></tr>`,
    )
    .join('');
  return `<div class="nx-co-report-preview__split">${submittedSection(
    submitted.annual.title,
    submitted.annual.columns,
    annualRows,
    report.empty_text,
    submitted.annual.rows.length > 0,
  )}${submittedSection(
    submitted.capital.title,
    submitted.capital.columns,
    capitalRows,
    report.empty_text,
    submitted.capital.rows.length > 0,
  )}</div>`;
}

function previewShell(input: { dir: string; locale: string; title: string; body: string; toolbar?: string }): string {
  return `<!DOCTYPE html>
<html dir="${input.dir === 'rtl' ? 'rtl' : 'ltr'}" lang="${escapeHtml(input.locale)}">
<head>
<meta charset="utf-8"/>
<title>${escapeHtml(input.title)}</title>
<style>${PRINT_CSS}</style>
</head>
<body>
  ${input.toolbar ?? ''}
  ${input.body}
</body>
</html>`;
}

export function buildClientOperationsPrintableReportLoadingHtml(input: {
  dir: 'rtl' | 'ltr';
  locale: string;
  title: string;
  message: string;
}): string {
  return previewShell({
    dir: input.dir,
    locale: input.locale,
    title: input.title,
    body: `<div class="nx-co-report-preview__loading"><div class="nx-co-report-preview__spinner" aria-hidden="true"></div><p>${escapeHtml(input.message)}</p></div>`,
  });
}

export function buildClientOperationsPrintableReportPreviewHtml(
  report: ClientOperationsPrintableReportAggregate,
): string {
  const limitations = report.limitations
    .map((item) => `<p class="nx-co-report-preview__limit">${escapeHtml(item.message)}</p>`)
    .join('');
  const body =
    report.layout === 'split_submitted' ? submittedTables(report) : handleTable(report);
  const toolbar = `<div class="nx-co-report-preview__toolbar">
    <button type="button" data-report-action="print">${escapeHtml(report.print_label)}</button>
    <button type="button" data-report-action="pdf">${escapeHtml(report.save_pdf_label)}</button>
    <button type="button" data-report-action="close">${escapeHtml(report.close_label)}</button>
  </div>`;
  const page = `<div class="nx-co-report-preview__page">
    <header class="nx-co-report-preview__masthead">
      <h1 class="nx-co-report-preview__title">${escapeHtml(report.title)}</h1>
      <p class="nx-co-report-preview__meta">${escapeHtml(report.organization.display_name)} · ${escapeHtml(report.working_year_label)} · ${escapeHtml(report.generated_on_label)} · ${escapeHtml(report.records_label)}</p>
    </header>
    ${limitations}
    ${body}
  </div>
  <script>
    function runPrint() { window.focus(); window.print(); }
    document.querySelectorAll('[data-report-action="print"], [data-report-action="pdf"]').forEach(function (btn) {
      btn.addEventListener('click', runPrint);
    });
    document.querySelector('[data-report-action="close"]')?.addEventListener('click', function () { window.close(); });
  </script>`;
  return previewShell({
    dir: report.dir,
    locale: report.locale,
    title: report.title,
    toolbar,
    body: page,
  });
}
