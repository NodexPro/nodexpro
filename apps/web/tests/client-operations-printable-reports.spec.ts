import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildClientOperationsPrintableReportLoadingHtml,
  buildClientOperationsPrintableReportPreviewHtml,
  type ClientOperationsPrintableReportAggregate,
} from '../src/lib/client-operations-printable-report-preview.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const pageSource = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const printSpecSource = readFileSync(join(dir, '../src/lib/client-operations-print.pure.ts'), 'utf8');
const sheetCss = readFileSync(join(dir, '../src/styles/nx-client-operations-spreadsheet.css'), 'utf8');

function fixture(partial: Partial<ClientOperationsPrintableReportAggregate>): ClientOperationsPrintableReportAggregate {
  return {
    report_type: 'annual_to_handle',
    working_year: 2026,
    locale: 'he',
    dir: 'rtl',
    organization: { display_name: 'משרד בדיקה' },
    title: 'דוחות שנתיים לטיפול',
    working_year_label: 'שנת עבודה 2026',
    generated_on_label: 'תאריך הפקה 05/12/2026',
    records_label: '2 רשומות',
    empty_text: 'אין רשומות להצגה',
    print_label: 'הדפסה',
    save_pdf_label: 'שמירה כ-PDF',
    close_label: 'סגירה',
    limitations: [],
    layout: 'handle_table',
    handle: {
      columns: [
        { key: 'client_name', label: 'שם הלקוח' },
        { key: 'tax_id', label: 'ת.ז.' },
        { key: 'due_date', label: 'מועד הגשה' },
        { key: 'days_remaining', label: 'ימים שנותרו' },
        { key: 'missing_documents', label: 'מסמכים חסרים' },
      ],
      rows: [],
      row_count: 0,
    },
    submitted: null,
    ...partial,
  };
}

test('reports button sits beside unchanged print control', () => {
  const printAt = viewSource.indexOf('data-testid="print-control"');
  const reportsAt = viewSource.indexOf('data-testid="reports-control"');
  assert.ok(printAt >= 0 && reportsAt > printAt);
  const printSlice = viewSource.slice(printAt, printAt + 420);
  assert.match(printSlice, /onClick=\{handlePrint\}/);
  assert.match(viewSource, /clientOperations\.reportsAnnualToHandle/);
  assert.match(viewSource, /openPrintableReport\(reportType\)/);
  assert.match(viewSource, /'submitted'/);
  assert.doesNotMatch(pageSource, /printable-report/);
  assert.match(viewSource, /moduleClientOperationsPrintableReport/);
  assert.match(viewSource, /buildClientOperationsPrintableReportLoadingHtml/);
  assert.match(viewSource, /clientOperations\.reportsOpening/);
  assert.doesNotMatch(viewSource, /localStorage|sessionStorage|indexedDB/i);
  assert.match(sheetCss, /\.nx-co-sheet__toolbar\s*\{[\s\S]*?flex-wrap:\s*nowrap/);
  assert.match(sheetCss, /\.nx-co-sheet__search-field input\s*\{[\s\S]*?width:\s*176px/);
  assert.match(sheetCss, /\.nx-co-sheet__btn--icon/);
  assert.doesNotMatch(sheetCss, /width:\s*min\(240px,\s*42vw\)/);
  const reportsBtnSlice = viewSource.slice(reportsAt, reportsAt + 520);
  assert.doesNotMatch(reportsBtnSlice, /is-active/);
  assert.match(viewSource, /createPortal\(/);
  assert.match(viewSource, /placeClientOperationsToolbarMenu/);
  assert.match(viewSource, /data-testid="reports-menu"/);
  assert.match(viewSource, /\.nx-co-sheet__reports-menu/);
  assert.match(sheetCss, /\.nx-co-sheet__reports-menu\s*\{[\s\S]*?position:\s*fixed/);
  assert.match(sheetCss, /\.nx-co-sheet__reports-menu\s*\{[\s\S]*?width:\s*260px/);
  assert.match(sheetCss, /\.nx-co-sheet__reports-menu\s*\{[\s\S]*?color:\s*#ffffff/);
  assert.doesNotMatch(
    sheetCss,
    /\.nx-co-sheet__reports-menu\s*\{[^}]*background:\s*#fff/,
  );
  assert.match(sheetCss, /\.nx-co-sheet__reports-item-icon/);
  assert.match(viewSource, /\.nx-co-sheet__reports-wrap, \.nx-co-sheet__reports-menu/);
});

test('preview HTML is landscape A4, repeats headers, and paints overdue red', () => {
  const html = buildClientOperationsPrintableReportPreviewHtml(
    fixture({
      handle: {
        columns: [
          { key: 'client_name', label: 'שם הלקוח' },
          { key: 'tax_id', label: 'ת.ז.' },
          { key: 'due_date', label: 'מועד הגשה' },
          { key: 'days_remaining', label: 'ימים שנותרו' },
          { key: 'missing_documents', label: 'מסמכים חסרים' },
        ],
        rows: [
          {
            row_id: '1',
            client_name: 'אלון כהן',
            tax_id: '123456789',
            due_date_display: '01/12/2026',
            days_remaining: -4,
            days_remaining_display: 'באיחור 4 ימים',
            overdue: true,
            missing_documents: {
              kind: 'list',
              text: '',
              names: ['טופס 106, כולל נספח', 'דוח רווח והפסד'],
            },
          },
          {
            row_id: '2',
            client_name: 'נועה לוי',
            tax_id: '987654321',
            due_date_display: '05/12/2026',
            days_remaining: 0,
            days_remaining_display: 'היום',
            overdue: false,
            missing_documents: { kind: 'none', text: 'אין מסמכים חסרים', names: [] },
          },
        ],
        row_count: 2,
      },
    }),
  );
  assert.match(html, /dir="rtl"/);
  assert.match(html, /size: A4 landscape/);
  assert.match(html, /thead \{ display: table-header-group; \}/);
  assert.match(html, /page-break-inside: avoid/);
  assert.match(html, /class="nx-co-report-cell--days_remaining is-overdue"/);
  assert.match(html, /אלון כהן/);
  assert.match(html, /באיחור 4 ימים/);
  assert.doesNotMatch(html, />-4</);
  assert.match(html, /colgroup/);
  assert.match(html, /nx-co-report-col--client_name/);
  assert.match(html, /nx-co-report-preview__docs-list/);
  assert.match(html, /grid-template-columns: 1fr 1fr/);
  assert.match(html, /טופס 106, כולל נספח/);
  assert.match(html, /דוח רווח והפסד/);
  assert.doesNotMatch(html, /טופס 106, כולל נספח, דוח/);
  assert.doesNotMatch(html, /nx-co-sheet__toolbar/);
  assert.match(html, /data-report-action="print"/);
  assert.match(html, /data-report-action="pdf"/);
});

test('submitted preview is two equal columns and keeps tax year only on annual', () => {
  const html = buildClientOperationsPrintableReportPreviewHtml(
    fixture({
      report_type: 'submitted',
      title: 'דוחות שהוגשו',
      layout: 'split_submitted',
      handle: null,
      submitted: {
        annual: {
          title: 'דוחות שנתיים',
          columns: [
            { key: 'identity', label: 'לקוח / ת.ז.' },
            { key: 'filed_on_tax_year', label: 'תאריך הגשה / שנת מס' },
            { key: 'filing_tab', label: 'חודש' },
          ],
          rows: [
            {
              row_id: 'a',
              identity_display: 'אלון · 123',
              submitted_on_display: '02/11/2026',
              tax_year_display: '2025',
              filing_tab_display: '11.26',
            },
          ],
          row_count: 1,
        },
        capital: {
          title: 'הצהרות הון',
          columns: [
            { key: 'identity', label: 'לקוח / ת.ז.' },
            { key: 'filed_on', label: 'תאריך הגשה' },
            { key: 'filing_tab', label: 'חודש' },
          ],
          rows: [
            {
              row_id: 'c',
              identity_display: 'נועה · 987',
              submitted_on_display: '03/11/2026',
              filing_tab_display: 'אין נתונים',
            },
          ],
          row_count: 1,
        },
      },
    }),
  );
  assert.match(html, /nx-co-report-preview__split/);
  assert.match(html, /דוחות שנתיים/);
  assert.match(html, /הצהרות הון/);
  assert.match(html, /2025/);
  assert.match(html, /אין נתונים/);
  assert.doesNotMatch(html, /daysRemainingUntilDue|calendarDaysDiff/);
  assert.match(printSpecSource, /selectPrintableColumnKeys/);
});

test('English and Russian chrome stay LTR', () => {
  const en = buildClientOperationsPrintableReportPreviewHtml(
    fixture({ locale: 'en', dir: 'ltr', title: 'Annual Returns to Handle', handle: { columns: [], rows: [], row_count: 0 } }),
  );
  const ru = buildClientOperationsPrintableReportPreviewHtml(
    fixture({ locale: 'ru', dir: 'ltr', title: 'Годовые отчёты в работе', handle: { columns: [], rows: [], row_count: 0 } }),
  );
  assert.match(en, /dir="ltr"/);
  assert.match(ru, /dir="ltr"/);
  assert.match(ru, /Годовые отчёты в работе/);
});

test('loading preview is compact and does not render a stale table', () => {
  const html = buildClientOperationsPrintableReportLoadingHtml({
    dir: 'rtl',
    locale: 'he',
    title: 'דוחות',
    message: 'טוען דוח…',
  });
  assert.match(html, /nx-co-report-preview__loading/);
  assert.match(html, /טוען דוח…/);
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /<script/);
});

test('preview escapes client and document names for HTML', () => {
  const html = buildClientOperationsPrintableReportPreviewHtml(
    fixture({
      handle: {
        columns: [
          { key: 'client_name', label: 'שם הלקוח' },
          { key: 'tax_id', label: 'ת.ז.' },
          { key: 'due_date', label: 'מועד הגשה' },
          { key: 'days_remaining', label: 'ימים שנותרו' },
          { key: 'missing_documents', label: 'מסמכים חסרים' },
        ],
        rows: [
          {
            row_id: 'x',
            client_name: '<img src=x onerror=alert(1)>',
            tax_id: '1',
            due_date_display: '01/01/2026',
            days_remaining: 1,
            days_remaining_display: '1 ימים',
            overdue: false,
            missing_documents: {
              kind: 'list',
              text: '',
              names: ['<script>alert(1)</script>'],
            },
          },
        ],
        row_count: 1,
      },
    }),
  );
  assert.doesNotMatch(html, /<img src=x/);
  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;img src=x/);
  assert.match(html, /&lt;script&gt;alert/);
});
