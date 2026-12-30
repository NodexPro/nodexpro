/**
 * Client Operations reporting dashboard — dumb UI over backend aggregate.
 * Status, priority, KPI counts and previous-period facts must not be computed in the browser.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  clientOperationsRegistryRowWashClass,
  isClientOperationsOfficeInactiveRow,
} from '../src/lib/client-operations-office-inactive-row.pure.ts';

const dir = dirname(fileURLToPath(import.meta.url));
const viewSource = readFileSync(
  join(dir, '../src/components/client-operations/ClientOperationsRegistryView.tsx'),
  'utf8',
);
const pageSource = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const endpointsSource = readFileSync(join(dir, '../src/api/endpoints.ts'), 'utf8');
const cssSource = readFileSync(
  join(dir, '../src/styles/nx-client-operations-spreadsheet.css'),
  'utf8',
);
const en = JSON.parse(readFileSync(join(dir, '../src/i18n/en.json'), 'utf8')) as {
  clientOperations: { registry: { reporting: Record<string, unknown> } };
};
const he = JSON.parse(readFileSync(join(dir, '../src/i18n/he.json'), 'utf8')) as {
  clientOperations: { registry: { reporting: Record<string, unknown> } };
};

test('registry GET carries KPI filter; dashboard comes from aggregate only', () => {
  assert.match(endpointsSource, /filter_reporting_kpi/);
  assert.match(endpointsSource, /annual_kpi_tax_year/);
  assert.match(pageSource, /reporting_dashboard/);
  assert.match(pageSource, /setReportingDashboard\(data\?\.reporting_dashboard/);
  assert.match(pageSource, /reportingDashboard=\{reportingDashboard\}/);
  assert.match(viewSource, /data-testid="client-operations-reporting-dashboard"/);
  assert.doesNotMatch(viewSource, /CLIENT_OPERATIONS_REPORTING_WARNING_DAYS/);
  assert.doesNotMatch(viewSource, /NATIONAL_INSURANCE_DEDUCTIONS_PERIODIC_DUE_DAY/);
  assert.doesNotMatch(viewSource, /nationalInsuranceDeductionsPeriodicDueDate/);
  assert.doesNotMatch(viewSource, /days_until_due\s*[<>=]/);
  assert.doesNotMatch(pageSource, /open_overdue_count\s*\+/);
});

test('annual KPI year picker is a query param; frontend does not compute the year list', () => {
  assert.match(viewSource, /data-testid="client-operations-annual-kpi-year"/);
  assert.match(viewSource, /annual_kpi_tax_year:\s*Number\(year\)/);
  assert.match(viewSource, /card\.annual_tax_year_options\.map/);
  assert.doesNotMatch(viewSource, /ANNUAL_KPI_FIRST_TAX_YEAR/);
  assert.doesNotMatch(pageSource, /available_tax_years\.push/);
  assert.match(pageSource, /annual_kpi_tax_year/);
});

test('KPI cubes are informational; only the annual year select changes query', () => {
  const dashSlice = viewSource.slice(
    viewSource.indexOf('const renderReportingKpis'),
    viewSource.indexOf('const renderPreviousPeriods'),
  );
  assert.doesNotMatch(dashSlice, /<button[\s\S]*data-testid="client-operations-reporting-kpi"/);
  assert.doesNotMatch(dashSlice, /aria-pressed/);
  assert.doesNotMatch(dashSlice, /filter_reporting_kpi:\s*selected \? null : card\.id/);
  assert.doesNotMatch(dashSlice, /pointer-events:\s*none/);
  assert.doesNotMatch(dashSlice, /disabled/);
  assert.match(dashSlice, /data-testid="client-operations-annual-kpi-year"/);
  assert.match(dashSlice, /annual_kpi_tax_year:\s*Number\(year\)/);
  const kpiRule = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__reporting-kpi {'),
    cssSource.indexOf('.nx-co-sheet__reporting-kpi-label-row {'),
  );
  assert.match(kpiRule, /cursor:\s*default/);
  assert.doesNotMatch(kpiRule, /cursor:\s*pointer/);
  assert.doesNotMatch(kpiRule, /pointer-events:\s*none/);
  assert.doesNotMatch(cssSource, /\.nx-co-sheet__reporting-kpi:hover/);
  assert.doesNotMatch(cssSource, /\.nx-co-sheet__reporting-kpi\.is-selected/);
  assert.match(cssSource, /\.nx-co-sheet__reporting-kpi-year[\s\S]*?cursor:\s*pointer/);
  assert.match(cssSource, /\.nx-co-sheet__reporting-kpi\.is-annual \.nx-co-sheet__reporting-kpi-label-row[\s\S]*?justify-content:\s*space-between/);
  assert.match(cssSource, /\.nx-co-sheet__reporting-kpi-year-menu[\s\S]*?#123756/);
  assert.match(cssSource, /\.nx-co-sheet__reporting-kpi-year-caret/);
  const yearMenuCss = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__reporting-kpi-year-menu {'),
    cssSource.indexOf('.nx-co-sheet__reporting-kpi-year-option {'),
  );
  assert.match(yearMenuCss, /position:\s*fixed/);
  assert.match(yearMenuCss, /z-index:\s*1300/);
  assert.doesNotMatch(yearMenuCss, /position:\s*absolute/);
  assert.match(dashSlice, /createPortal\(/);
  assert.match(dashSlice, /document\.body/);
  assert.match(viewSource, /placeAnnualKpiYearMenu/);
  assert.match(viewSource, /data-testid="client-operations-annual-kpi-year-menu"/);
  assert.match(cssSource, /minmax\(7\.2rem, 1\.28fr\)/);
  assert.doesNotMatch(dashSlice, /<select/);
  assert.match(viewSource, /mark_client_operations_obligation_reported/);
  assert.match(viewSource, /mark_client_operations_obligation_not_reported/);
  assert.match(viewSource, /confirm_client_operations_obligation_filed_with_payment/);
  assert.match(viewSource, /confirm_client_operations_obligation_tax_payment/);
  assert.match(viewSource, /obligation_id:\s*reportingCell\.obligation_id/);
  assert.doesNotMatch(viewSource, /PATCH/);
});

test('row/cell tones, overdue marker, KPI and previous-period chrome exist', () => {
  assert.match(viewSource, /clientOperationsRegistryRowWashClass\(row\)/);
  assert.match(viewSource, /filingCellPresentationClass\(reportingCell\)/);
  assert.match(viewSource, /nx-co-sheet__reporting-overdue/);
  assert.match(viewSource, /onPeriodChange\?\.\(item\.navigate_period_key\)/);
  assert.match(cssSource, /\.nx-co-sheet__plain-dash\b/);
  assert.match(cssSource, /\.nx-co-sheet__table tbody tr\.is-reporting-row-complete td\.is-row-tone-paint/);
  assert.match(cssSource, /\.nx-co-sheet__table tbody td\.is-reporting-cell-overdue/);
  assert.match(cssSource, /\.nx-co-sheet__table tbody td\.is-reporting-cell-payment_outstanding/);
  assert.match(
    cssSource,
    /tr\.is-reporting-row-complete td\.is-row-tone-paint\.is-reporting-cell-submitted[\s\S]*rgba\(34,\s*197,\s*94,\s*0\.07\)/,
  );
});

test('frozen cells paint the same row tone; N/A dash and hover stay unboxed', () => {
  assert.match(
    cssSource,
    /\.nx-co-sheet__table\.is-frozen tbody tr\.is-reporting-row-warning td\[data-freeze='true'\]/,
  );
  assert.match(
    cssSource,
    /\.nx-co-sheet__table\.is-frozen tbody tr\.is-reporting-row-overdue td\[data-freeze='true'\]/,
  );
  assert.match(
    cssSource,
    /\.nx-co-sheet__table\.is-frozen tbody tr\.is-reporting-row-urgent td\[data-freeze='true'\]/,
  );
  const frozenDefault = cssSource.slice(
    cssSource.indexOf(".nx-co-sheet__table.is-frozen [data-freeze='true'] {"),
    cssSource.indexOf(".nx-co-sheet__table.is-frozen thead [data-freeze='true'] {"),
  );
  assert.match(frozenDefault, /background:\s*var\(--nx-table-bg\)/);
  assert.doesNotMatch(frozenDefault, /background:\s*inherit/);
  assert.match(cssSource, /td\.is-manual-status-ready \{\s*background:\s*#ffd43b !important/);
  const hoverBlock = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__frequency-cell:hover'),
    cssSource.indexOf('.nx-co-sheet__frequency-cell.is-action_required'),
  );
  assert.doesNotMatch(hoverBlock, /rgba\(19,\s*191,\s*208/);
  assert.match(hoverBlock, /:focus-visible/);
  assert.match(viewSource, /display_dash \? \([\s\S]*?nx-co-sheet__plain-dash/);
  assert.match(viewSource, /identityText && identityText !== '—'/);
  assert.match(viewSource, /must NOT overwrite configured labels/);
  assert.doesNotMatch(viewSource, /className="nx-co-sheet__reporting-dash"/);
  const dashRule = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__plain-dash,'),
    cssSource.indexOf('.nx-co-sheet__reporting-cell'),
  );
  assert.match(dashRule, /background:\s*none/);
  assert.match(dashRule, /border-radius:\s*0/);
  assert.doesNotMatch(cssSource, /td\.is-not-applicable \{\s*background:\s*#f8fafc/);
});

test('payment modal is Create Client-styled, has no Yes preselect, and cancel does not file', () => {
  assert.match(viewSource, /data-testid="client-operations-payment-modal"/);
  assert.match(viewSource, /data-testid="client-operations-filing-paid"/);
  assert.match(viewSource, /detail\.can_mark_paid/);
  assert.match(viewSource, /disabled=\{!paidEnabled\}/);
  assert.match(viewSource, /nx-client-create--deep-ocean-glass/);
  assert.match(viewSource, /selected: null/);
  assert.match(viewSource, /disabled=\{!paymentModal\.selected\}/);
  assert.match(viewSource, /setPaymentModal\(null\)/);
  assert.match(viewSource, /reportingCell\?\.overlay_visible && col\.key !== 'payroll'/);
  assert.doesNotMatch(viewSource, /\['vat', 'income_tax_advance'/);
  assert.doesNotMatch(viewSource, /data-testid="client-operations-payments-outstanding-kpi"/);
  assert.doesNotMatch(viewSource, /mark_obligation_reported_and_paid/);
});

test('EN/HE reporting dashboard keys exist without hardcoded Hebrew chrome in the new strip', () => {
  const enReporting = en.clientOperations.registry.reporting;
  const heReporting = he.clientOperations.registry.reporting;
  assert.equal(typeof enReporting.previousIncomplete, 'string');
  assert.equal(typeof heReporting.previousIncomplete, 'string');
  assert.equal(typeof (enReporting.kpi as { vat: string }).vat, 'string');
  assert.equal(typeof (heReporting.kpi as { vat: string }).vat, 'string');
  assert.equal((enReporting.kpi as { incomeTax: string }).incomeTax, 'Income tax');
  assert.equal((heReporting.kpi as { incomeTax: string }).incomeTax, 'מס הכנסה');
  assert.equal(typeof (enReporting.kpi as { incomeTaxDeductions: string }).incomeTaxDeductions, 'string');
  assert.equal(typeof (heReporting.kpi as { incomeTaxDeductions: string }).incomeTaxDeductions, 'string');
  assert.equal(typeof (enReporting.kpi as { nationalInsuranceDeductions: string }).nationalInsuranceDeductions, 'string');
  assert.equal(typeof (heReporting.kpi as { nationalInsuranceDeductions: string }).nationalInsuranceDeductions, 'string');
  assert.equal((enReporting.kpi as { annual: string }).annual, 'Annual reports');
  assert.equal((heReporting.kpi as { annual: string }).annual, 'דוחות שנתיים');
  assert.equal((heReporting.kpi as { incomeTaxDeductions: string }).incomeTaxDeductions, 'מס הכנסה ניכויים');
  assert.equal((heReporting.kpi as { nationalInsuranceDeductions: string }).nationalInsuranceDeductions, 'ביטוח לאומי ניכויים');
  assert.equal(typeof (enReporting.kpi as { capitalDeclaration: string }).capitalDeclaration, 'string');
  assert.equal(typeof (heReporting.kpi as { capitalDeclaration: string }).capitalDeclaration, 'string');
  assert.match((heReporting.kpi as { capitalDeclaration: string }).capitalDeclaration, /[\u0590-\u05FF]/);
  assert.equal(typeof (enReporting.kpi as { paymentsOutstanding: string }).paymentsOutstanding, 'string');
  assert.equal(typeof (heReporting.kpi as { paymentsOutstanding: string }).paymentsOutstanding, 'string');
  assert.equal(typeof (enReporting.payment as { question: string }).question, 'string');
  assert.equal(typeof (heReporting.payment as { question: string }).question, 'string');
  assert.equal(typeof (enReporting.cell as { informational: string }).informational, 'string');
  assert.equal(typeof (heReporting.cell as { informational: string }).informational, 'string');
  assert.equal(typeof (enReporting.period as { monthly: string; bimonthly: string }).monthly, 'string');
  assert.equal(typeof (heReporting.period as { monthly: string; bimonthly: string }).bimonthly, 'string');
  assert.match((enReporting.cell as { informational: string }).informational, /Informational/);
  assert.match((heReporting.cell as { informational: string }).informational, /[\u0590-\u05FF]/);
  const dashSlice = viewSource.slice(
    viewSource.indexOf('const renderReportingKpis'),
    viewSource.indexOf('const renderFilterBar'),
  );
  assert.doesNotMatch(dashSlice, /[\u0590-\u05FF]/);
  assert.doesNotMatch(dashSlice, /card\.remaining_count/);
  assert.match(dashSlice, /card\.submitted_count/);
  assert.match(dashSlice, /card\.total_count/);
});

test('desktop and mobile previous periods render the same aggregate counts', () => {
  assert.match(viewSource, /previous\.incomplete_count/);
  assert.match(viewSource, /previous\.overdue_count/);
  assert.match(viewSource, /item\.overdue \? 'is-overdue'/);
  assert.match(viewSource, /nx-co-sheet__mobile-previous">\{renderPreviousPeriods\(\)\}/);
  assert.equal((viewSource.match(/function renderPreviousPeriods|const renderPreviousPeriods/g) ?? []).length, 1);
  assert.doesNotMatch(viewSource, /open_overdue_count\s*\+\s*previous/);
});

test('10.26 row chrome renders backend tones; previous KPI overdue is not applied to rows', () => {
  assert.match(viewSource, /clientOperationsRegistryRowWashClass\(row\)/);
  assert.match(viewSource, /filingCellPresentationClass\(reportingCell\)/);
  assert.match(viewSource, /previous\.overdue_count/);
  const rowClassSlice = viewSource.slice(
    viewSource.indexOf('clientOperationsRegistryRowWashClass(row)'),
    viewSource.indexOf('clientOperationsRegistryRowWashClass(row)') + 200,
  );
  assert.doesNotMatch(rowClassSlice, /previous\.overdue/);
  assert.match(viewSource, /obligation_id:\s*reportingCell\.obligation_id/);
  assert.doesNotMatch(viewSource, /computeNextVatDivuachDueDate/);
  assert.doesNotMatch(viewSource, /19 לחודש|23 לחודש/);
});

test('EN/HE reporting strings and RTL/LTR follow the selected language', () => {
  const i18nSource = readFileSync(join(dir, '../src/i18n/I18nProvider.tsx'), 'utf8');
  assert.match(i18nSource, /document\.documentElement\.dir = lang === 'he' \? 'rtl' : 'ltr'/);
  assert.match(viewSource, /dir=\{lang === 'he' \? 'rtl' : 'ltr'\}/);
  assert.match(cssSource, /max-width:\s*100%/);
  const enPeriod = (en.clientOperations.registry.reporting as { period: { monthly: string; bimonthly: string } }).period;
  const hePeriod = (he.clientOperations.registry.reporting as { period: { monthly: string; bimonthly: string } }).period;
  assert.equal(enPeriod.monthly, '{{period}}');
  assert.equal(hePeriod.bimonthly, '{{start}}–{{end}}');
  assert.match((en.clientOperations.registry.reporting as { cell: { informational: string } }).cell.informational, /Informational/);
  assert.match((he.clientOperations.registry.reporting as { cell: { informational: string } }).cell.informational, /[\u0590-\u05FF]/);
});

test('reporting KPI cards stay presentation-only:  submitted/total, wrap, no remaining line', () => {
  const dashSlice = viewSource.slice(
    viewSource.indexOf('const renderReportingKpis'),
    viewSource.indexOf('const renderFilterBar'),
  );
  assert.match(dashSlice, /card\.submitted_count/);
  assert.match(dashSlice, /card\.total_count/);
  assert.match(dashSlice, /value_kind === 'count'/);
  assert.match(dashSlice, /data-value-kind/);
  assert.doesNotMatch(dashSlice, /card\.remaining_count/);
  assert.doesNotMatch(dashSlice, /t\(.*remaining/);
  assert.doesNotMatch(viewSource, /submitted_count\s*\+/);
  assert.doesNotMatch(viewSource, /total_count\s*-/);
  assert.match(cssSource, /\.nx-co-sheet__reporting-kpis[\s\S]*?grid-template-columns:/);
  assert.doesNotMatch(viewSource, /data-testid="client-operations-payments-outstanding-kpi"/);
  assert.match(viewSource, /reportingDashboard\.kpi_cards\.map/);
  assert.match(viewSource, /nx-co-registry__kpis/);
  assert.match(viewSource, /nx-co-registry__previous/);
  const desktopKpiStrip = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__reporting-kpis {'),
    cssSource.indexOf('.nx-co-sheet__reporting-kpi {'),
  );
  assert.doesNotMatch(desktopKpiStrip, /overflow-x:\s*auto/);
});

test('payments outstanding cube is not painted; seven filing cards share the strip', () => {
  const dashSlice = viewSource.slice(
    viewSource.indexOf('const renderReportingKpis'),
    viewSource.indexOf('const renderPreviousPeriods'),
  );
  assert.doesNotMatch(dashSlice, /payments_outstanding_kpi/);
  assert.doesNotMatch(dashSlice, /client-operations-payments-outstanding-kpi/);
  assert.doesNotMatch(dashSlice, /is-payment-outstanding/);
  assert.match(dashSlice, /reportingDashboard\.kpi_cards\.map/);
  assert.match(viewSource, /payments_outstanding_kpi\?:/);
  const kpiRule = cssSource.slice(
    cssSource.indexOf('.nx-co-sheet__reporting-kpis {'),
    cssSource.indexOf('.nx-co-sheet__reporting-kpi {'),
  );
  assert.match(kpiRule, /grid-template-columns:/);
  assert.doesNotMatch(kpiRule, /overflow-x:\s*auto/);
  const apiPure = readFileSync(
    join(dir, '../../api/src/domains/client-operations/client-operations-reporting-dashboard.pure.ts'),
    'utf8',
  );
  assert.match(apiPure, /export function buildPaymentsOutstandingKpi/);
  assert.match(apiPure, /kpi_cards:\s*buildReportingKpiCards/);
  assert.equal(
    (he.clientOperations.registry.reporting.kpi as { paymentsOutstanding: string }).paymentsOutstanding,
    'תשלומים שטרם שולמו',
  );
});

test('self-employed NI modal is a compact two-column command surface', () => {
  const ni = (en.clientOperations.registry.reporting as { ni: Record<string, string> }).ni;
  const niHe = (he.clientOperations.registry.reporting as { ni: Record<string, string> }).ni;
  assert.equal(niHe.clientDetails, 'פרטי לקוח');
  assert.equal(niHe.handlingTitle, 'אופן תשלום / טיפול');
  assert.equal(niHe.clientPays, 'לקוח משלם לבד');
  assert.equal(niHe.manualMonthly, 'טיפול ידני חודשי');
  assert.equal(niHe.monthHandled, 'טיפול החודש הושלם');
  assert.equal(typeof ni.methodUnresolved, 'string');
  assert.match(viewSource, /nx-co-ni-modal__grid/);
  assert.match(viewSource, /ops\.handling_options\.map/);
  assert.match(viewSource, /handling_method:\s*method/);
  assert.match(viewSource, /confirm_month_handled:\s*resolve/);
  assert.match(viewSource, /data-handling-method=\{ops\.handling_method \?\? 'unresolved'\}/);
  assert.match(viewSource, /ops\.ni_indicator_alert/);
  assert.match(viewSource, /data-january-confirmation/);
  assert.doesNotMatch(viewSource, /SELF_EMPLOYED_NI_OFFICE_REMINDER_DAY/);
  assert.doesNotMatch(viewSource, /standingOrderActive/);
  assert.doesNotMatch(viewSource, /nx-co-ops-modal__check/);
  assert.match(cssSource, /\.nx-co-ni-modal\.nx-clients-modal[\s\S]*?width:\s*min\(580px/);
  assert.match(cssSource, /@media \(max-width:\s*560px\)[\s\S]*?\.nx-co-ni-modal__grid[\s\S]*?grid-template-columns:\s*1fr/);
  assert.match(cssSource, /\.nx-co-sheet__ni-amount:hover[\s\S]*?background:\s*transparent/);
  assert.match(cssSource, /\.nx-co-sheet__ni-amount:focus-visible[\s\S]*?outline:\s*2px solid/);
  assert.match(viewSource, /nx-co-ni-overlay/);
  assert.match(viewSource, /nx-co-ni-modal__option\$\{selectedMethod === option\.id \? ' is-selected' : ''\}/);
  const niModalSrc = viewSource.slice(
    viewSource.indexOf('data-testid="client-operations-ni-modal"'),
    viewSource.indexOf('showCreateClient && canCreateCoreClient'),
  );
  assert.match(niModalSrc, /ClientOperationsModalSaveChrome/);
  assert.doesNotMatch(niModalSrc, /nx-btn-taxes-compact/);
  const niCss = cssSource.slice(
    cssSource.indexOf('.nx-co-ni-modal.nx-clients-modal'),
    cssSource.indexOf('.nx-co-sheet__reporting-check'),
  );
  assert.match(niCss, /grid-template-columns:\s*none/);
  assert.match(niCss, /label\.nx-co-ni-modal__option[\s\S]*?flex-direction:\s*row/);
  assert.match(niCss, /\.nx-co-ni-modal__option\.is-selected/);
  assert.match(niCss, /input\[type='radio'\][\s\S]*?clip:\s*rect\(0, 0, 0, 0\)/);
  assert.match(niCss, /accent-color:\s*#13bfd0/);
  assert.match(niCss, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/);
  assert.match(niCss, /rgba\(54,\s*169,\s*198,\s*0\.62\)/);
  assert.match(niCss, /rgba\(54, 169, 198, 0\.62\) 0%, rgba\(19, 191, 208, 0\.48\)/);
  assert.match(niCss, /border-top:\s*1px solid rgba\(210,\s*238,\s*255,\s*0\.28\)/);
  assert.doesNotMatch(niCss, /backdrop-filter:\s*blur/);
  assert.doesNotMatch(niCss, /#38bdf8 0%,\s*#3b82f6 30%,\s*#4f46e5 65%,\s*#7c3aed/);
  assert.doesNotMatch(niCss, /background:\s*#123756/);
  assert.doesNotMatch(niCss, /background:\s*#f4f7fb/);
  assert.doesNotMatch(niCss, /background:\s*#fff;/);
});

test('filed VAT cell tooltip uses backend דווח / דווח ושולם keys and orange/green chrome', () => {
  assert.match(viewSource, /title=\{cellTooltip\}/);
  assert.doesNotMatch(viewSource, /filed \? `\$\{text\} — \$\{statusLabel\}`/);
  assert.equal((he.clientOperations.registry.reporting.filing as { report: string }).report, 'דווח');
  assert.equal(
    (he.clientOperations.registry.reporting.filing as { reportAndPaid: string }).reportAndPaid,
    'דווח ושולם',
  );
  assert.match(
    (he.clientOperations.registry.reporting.filing as { alreadyFiled: string }).alreadyFiled,
    /[\u0590-\u05FF]/,
  );
  assert.match(
    (he.clientOperations.registry.reporting.filing as { noPermission: string }).noPermission,
    /[\u0590-\u05FF]/,
  );
  assert.match(viewSource, /title=\{reportDisabledReason \? t\(reportDisabledReason\) : undefined\}/);
  assert.match(cssSource, /td\.is-filing-chrome-filed_unpaid[\s\S]*rgba\(249,\s*115,\s*22/);
  assert.match(cssSource, /td\.is-filing-chrome-filed_paid[\s\S]*rgba\(34,\s*197,\s*94/);
});

test('VAT/ITA modal always shows backend payment_state when payment applies', () => {
  assert.match(viewSource, /detail\.payment_applies \?/);
  assert.match(viewSource, /reportingPaymentStateLabelKey\(detail\.payment_state\)/);
  assert.doesNotMatch(viewSource, /detail\.can_record_payment \?/);
  assert.equal(
    (he.clientOperations.registry.reporting.filing as { paymentStatus: string }).paymentStatus,
    'סטטוס תשלום',
  );
});

test('VAT filing buttons stay command-gated; tab switch refreshes aggregate without local history writes', () => {
  assert.match(viewSource, /const canMutate = Boolean\(canEdit && onRegistryCommand && !filingActionPending && !evidencePending\)/);
  assert.match(viewSource, /disabled=\{!reportEnabled\}/);
  assert.match(viewSource, /disabled=\{!reportAndPayEnabled\}/);
  assert.match(viewSource, /buildFilingActionCommandBody/);
  assert.doesNotMatch(viewSource, /can_report\s*=\s*true/);
  assert.doesNotMatch(viewSource, /runPreparePeriodVatObligation/);
  assert.doesNotMatch(viewSource, /can_prepare_filing/);
  assert.doesNotMatch(viewSource, /command: 'ensure_client_operations_period_vat_obligation'/);
  assert.doesNotMatch(
    viewSource,
    /const openFilingDetailModal[\s\S]{0,900}ensure_client_operations_period_vat_obligation/,
  );
  assert.match(pageSource, /operational_period_key: operationalPeriodKey/);
  assert.doesNotMatch(pageSource, /preferCache/);
  assert.doesNotMatch(pageSource, /setRows\(\(prev\)[\s\S]*filing_detail/);
  assert.match(pageSource, /setReportingDashboard\(data\?\.reporting_dashboard/);
  assert.doesNotMatch(pageSource, /ensure_client_operations_period_vat_obligation/);
});

test('עוסק פטור VAT cell paints identity XOR backend declaration square; tooltip is i18n', () => {
  assert.match(viewSource, /declarationMark\?\.visible/);
  assert.match(viewSource, /data-testid="client-operations-exempt-declaration"/);
  assert.match(viewSource, /t\(declarationMark\.tooltip_key\)/);
  assert.doesNotMatch(
    viewSource,
    /declarationMark\?\.visible[\s\S]{0,400}identityText && identityText !== '—' \?/,
  );
  assert.doesNotMatch(viewSource, /הצהרת עסק פטור/);
  assert.equal(
    (he.clientOperations.registry.reporting as { cell: { exemptDeclaration: string } }).cell.exemptDeclaration,
    'הצהרת עסק פטור',
  );
  assert.equal(
    (en.clientOperations.registry.reporting as { cell: { exemptDeclaration: string } }).cell.exemptDeclaration,
    'Exempt business declaration',
  );
  assert.match(cssSource, /\.nx-co-sheet__vat-patur\b/);
  assert.doesNotMatch(viewSource, /cell\.value \?\? row\.material_brought_flag/);
  assert.doesNotMatch(viewSource, /stream\.cell\?\.value \?\? r\.material_brought_flag/);
  assert.doesNotMatch(viewSource, /national_insurance_operations\?\.openable &&/);
});

test('inactive office rows use grey wash only — reporting overdue cannot share the tr', () => {
  assert.equal(isClientOperationsOfficeInactiveRow({ work_cells_enabled: false }), true);
  assert.equal(
    clientOperationsRegistryRowWashClass({
      work_cells_enabled: false,
      reporting: { row_tone: 'overdue' },
    }),
    'is-office-inactive',
  );
  assert.equal(
    clientOperationsRegistryRowWashClass({
      work_cells_enabled: true,
      reporting: { row_tone: 'urgent' },
    }),
    'is-reporting-row-urgent',
  );
  assert.equal(
    clientOperationsRegistryRowWashClass({
      work_cells_enabled: true,
      reporting: { row_tone: 'none' },
    }),
    '',
  );
  assert.match(viewSource, /clientOperationsRegistryRowWashClass\(row\)/);
  assert.doesNotMatch(
    viewSource,
    /is-office-inactive[\s\S]{0,80}is-reporting-row-\$\{row\.reporting\.row_tone\}/,
  );
});
