/**
 * Dashboard V2.5 drill-downs: glass list modals, fee-attention reuse,
 * Work Engine task lists, upcoming reports, hidden Quick actions.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const dashSrc = readFileSync(join(dir, '../src/pages/Dashboard.tsx'), 'utf8');
const dashCss = readFileSync(join(dir, '../src/styles/nx-dashboard.css'), 'utf8');
const modalSrc = readFileSync(join(dir, '../src/components/dashboard/DashboardDrilldownModal.tsx'), 'utf8');
const feeModalSrc = readFileSync(join(dir, '../src/components/dashboard/DashboardFeeBreakdownModal.tsx'), 'utf8');
const endpoints = readFileSync(join(dir, '../src/api/endpoints.ts'), 'utf8');
const routesSrc = readFileSync(join(dir, '../../api/src/domains/dashboard/dashboard.routes.ts'), 'utf8');
const providerSrc = readFileSync(
  join(dir, '../../api/src/domains/dashboard/providers/dashboard-office.provider.ts'),
  'utf8',
);
const listsSrc = readFileSync(join(dir, '../../api/src/domains/dashboard/dashboard-office-lists.service.ts'), 'utf8');
const reportingFactsSrc = readFileSync(
  join(dir, '../../api/src/domains/dashboard/dashboard-office-reporting-facts.rpc.ts'),
  'utf8',
);
const reportingSrc = readFileSync(
  join(dir, '../../api/src/domains/dashboard/dashboard-office-reporting.pure.ts'),
  'utf8',
);
const copySrc = readFileSync(join(dir, '../../api/src/domains/dashboard/dashboard-office-copy.pure.ts'), 'utf8');
const caseSrc = readFileSync(join(dir, '../src/pages/ClientOperationsClientCase.tsx'), 'utf8');

test('client KPIs and status segments open a Dashboard-owned glass list modal instead of navigating away', () => {
  assert.match(dashSrc, /action_key === 'open_client_list'/);
  assert.match(dashSrc, /dashboardOfficeClients\(\)/);
  assert.match(dashSrc, /DashboardDrilldownModal/);
  assert.match(dashSrc, /openClientList/);
  assert.doesNotMatch(dashSrc, /navigate\(kpi\.href\)/);
  assert.match(modalSrc, /createPortal\(/);
  assert.match(modalSrc, /document\.body/);
  assert.match(modalSrc, /Escape/);
  assert.doesNotMatch(modalSrc, /nx-modal/);
  assert.match(endpoints, /dashboard\/office-clients/);
  assert.match(routesSrc, /\/office-clients/);
  assert.match(routesSrc, /requireOfficeAdministration/);
  assert.match(providerSrc, /list_key: 'active'/);
  assert.match(providerSrc, /list_key: 'new_in_period'/);
  assert.match(providerSrc, /list_key: 'departed'/);
  assert.match(providerSrc, /list_key: 'status:active'/);
});

test('fee attention preview and View all reuse the existing breakdown modal with fee_attention', () => {
  assert.match(dashSrc, /openFeeAttention/);
  assert.match(dashSrc, /view_all_filter \?\? 'fee_attention'/);
  assert.match(dashSrc, /DashboardFeeBreakdownModal/);
  assert.match(providerSrc, /view_all_filter:[\s\S]*fee_attention/);
  assert.match(providerSrc, /tab=fees/);
  assert.match(caseSrc, /searchParams\.get\('tab'\)/);
  assert.doesNotMatch(dashSrc, /navigate\(c\.href\)/);
  assert.match(feeModalSrc, /dashboardOfficeFeeBreakdown\(\)/);
});

test('missing-fee client row opens the existing Client Operations workspace modal on Fees', () => {
  assert.match(dashSrc, /openMissingFeeClient/);
  assert.match(dashSrc, /clientOperationsWorkspaceOpenLocationState/);
  assert.match(dashSrc, /navigate\('\/m\/client-operations'/);
  assert.match(dashSrc, /tab: 'fees'/);
  assert.match(dashSrc, /clientId: client\.client_id/);
  assert.match(dashSrc, /onClick=\{\(\) => openMissingFeeClient\(c\)\}/);
  assert.match(dashSrc, /view_all_action === 'open_fee_breakdown'[\s\S]*onClick=\{openFeeAttention\}/);
  const nav = readFileSync(join(dir, '../src/pages/client-create-navigation.pure.ts'), 'utf8');
  assert.match(nav, /openTab: params\.tab/);
  const registrySrc = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
  assert.match(registrySrc, /pendingOpen\?\.openTab \?\? setupFolderRequest\?\.tab/);
});

test('task counters open Dashboard task lists from Work Engine states and do not stitch the queue aggregate', () => {
  assert.match(dashSrc, /action_key === 'open_task_list'/);
  assert.match(dashSrc, /dashboardOfficeTasks\(\)/);
  assert.match(dashSrc, /openTaskList/);
  assert.doesNotMatch(dashSrc, /navigate\(item\.href/);
  assert.doesNotMatch(dashSrc, /fetchWorkEngineQueueAggregate/);
  assert.match(providerSrc, /list_key: weStatus === 'ready' \? 'overdue' : null/);
  assert.match(providerSrc, /list_key: weStatus === 'ready' \? 'due_today'/);
  assert.match(providerSrc, /list_key: weStatus === 'ready' \? 'review_pending'/);
  assert.match(providerSrc, /key: 'missing_documents'/);
  assert.match(providerSrc, /status: 'unavailable'/);
  assert.match(listsSrc, /countOfficeAttentionWorkItems/);
  assert.match(listsSrc, /officeAttentionExcludedWorkTypesPostgrestIn/);
  assert.match(listsSrc, /not\('work_type'/);
  assert.match(listsSrc, /officeWorkTypeLabel/);
  assert.match(listsSrc, /detail:\s*\{/);
  assert.doesNotMatch(listsSrc, /work_type, item.period_key/);
  assert.doesNotMatch(listsSrc, /work_item_id=/);
  assert.doesNotMatch(dashSrc, /navigate\(\`\/work-engine/);
  assert.match(modalSrc, /row\.detail/);
  assert.match(modalSrc, /selectedDetail/);
  assert.doesNotMatch(listsSrc, /\.limit\(500\)/);
  assert.match(listsSrc, /\.range\(from, to\)/);
  assert.match(endpoints, /dashboard\/office-tasks/);
});

test('upcoming reports render backend groups and open authorized applicable-client lists', () => {
  assert.match(dashSrc, /nx-dashboard-deadlines-table/);
  assert.match(dashSrc, /open_reporting_clients/);
  assert.match(dashSrc, /dashboardOfficeReportingClients\(\)/);
  assert.match(copySrc, /מועד אחרון/);
  assert.match(copySrc, /סוג דיווח/);
  assert.match(copySrc, /Due date/);
  assert.match(copySrc, /Report type/);
  assert.match(listsSrc, /country_reporting_calendar_entries/);
  assert.match(listsSrc, /status', 'active'/);
  assert.match(listsSrc, /buildDashboardReportingSummaries/);
  assert.match(copySrc, /דיווחים באיחור/);
  assert.match(copySrc, /Overdue reports/);
  assert.match(reportingSrc, /clientAppliesToReportingEntry/);
  assert.match(reportingSrc, /buildDashboardReportingSummaries/);
  assert.match(reportingSrc, /resolveAnnualOperationalDateForPeriod/);
  assert.match(reportingSrc, /resolveVatObligationKeyFromClientTaxSettings/);
  assert.match(reportingFactsSrc, /client_annual_report_year_instances/);
  assert.match(reportingFactsSrc, /client_capital_declaration_instances/);
  assert.match(reportingFactsSrc, /operational_target_date/);
  assert.match(listsSrc, /officeControlDeadlines/);
  assert.match(listsSrc, /href: null/);
  assert.match(listsSrc, /reporting_col_reporting_period/);
  assert.match(listsSrc, /reporting_col_tax_year/);
  assert.match(listsSrc, /key: 'type'/);
  assert.match(listsSrc, /key: 'period'/);
  assert.match(listsSrc, /key: 'clients'/);
  assert.match(listsSrc, /key: 'due'/);
  assert.match(listsSrc, /formatDashboardOperationalTabDisplay/);
  assert.match(listsSrc, /bucket === 'upcoming' && !officeControl/);
  assert.match(reportingSrc, /summarizePeriodicFacts/);
  assert.match(dashSrc, /reporting_period_display_he/);
  assert.match(dashCss, /\.nx-dashboard-breakdown \{[\s\S]*width: min\(780px, 100%\)/);
  assert.match(dashCss, /\.nx-dashboard-breakdown \{[\s\S]*max-height: 80dvh/);
  assert.match(dashCss, /\.nx-dashboard-breakdown__search \{[\s\S]*height: 32px/);
  assert.match(dashSrc, /searchParams\.set\('reporting_period_key'/);
  assert.match(dashSrc, /searchParams\.set\('filing_due_date'/);
  assert.match(dashCss, /\.nx-dashboard-deadlines-table-wrap \{[\s\S]*overflow: visible/);
  assert.doesNotMatch(dashCss, /\.nx-dashboard-deadlines-table-wrap \{[\s\S]*max-height: 220px/);
  assert.doesNotMatch(listsSrc, /reporting_applicability/);
  assert.doesNotMatch(listsSrc, /reporting_office_control/);
  assert.match(reportingSrc, /projectDashboardOfficeControlDeadlines/);
  assert.doesNotMatch(reportingSrc, /15th|hardcode|work_items\.due_at/);
  assert.doesNotMatch(dashSrc, /מע\"מ רגיל|31\/5|hardcodedDue/);
  assert.match(endpoints, /dashboard\/office-reporting-clients/);
});

test('donut is smaller without clipping and Quick actions stay hidden without deleting backend capabilities', () => {
  assert.match(dashSrc, /const size = 100/);
  assert.match(dashSrc, /const r = 42/);
  assert.match(dashSrc, /fullCircle: frac >= 1 \|\| angle >= 359\.9/);
  assert.doesNotMatch(dashSrc, /const size = 132/);
  assert.match(dashCss, /\.nx-dashboard-donut \{[\s\S]*width: 100px/);
  assert.match(dashCss, /\.nx-dashboard-donut \{[\s\S]*overflow: visible/);
  assert.match(dashCss, /\.nx-dashboard-legend \{[\s\S]*grid-template-columns: 1fr 1fr/);
  assert.doesNotMatch(dashSrc, /office\.quick_actions\.actions/);
  assert.match(providerSrc, /quick_actions:/);
  assert.match(copySrc, /פעולות מהירות/);
  assert.doesNotMatch(dashSrc, /office\.recent_activity/);
  assert.match(providerSrc, /recent_activity:/);
  assert.match(dashSrc, /office\.kpis\.clients_left/);
});

test('reporting-client modal opens with a loading state and does not navigate to a client card', () => {
  assert.match(modalSrc, /setData\(null\)/);
  assert.match(modalSrc, /common\.loading/);
  assert.match(modalSrc, /showRowAction/);
  assert.doesNotMatch(listsSrc, /href: `\/m\/client-operations\/clients\/\$\{c\.client_id\}`/);
});

test('drill-down modal is bilingual, paginated on the server, and remounts to avoid duplicate fetches', () => {
  assert.match(modalSrc, /dir=\{dir\}/);
  assert.match(modalSrc, /page_size/);
  assert.match(modalSrc, /AbortController/);
  assert.match(modalSrc, /if \(!ac\.signal\.aborted\) setLoading\(false\)/);
  assert.match(feeModalSrc, /if \(!ac\.signal\.aborted\) setLoading\(false\)/);
  assert.match(dashSrc, /\{drilldownUrl \? \(/);
  assert.match(dashSrc, /key=\{drilldownUrl\}/);
  assert.match(copySrc, /Open client card/);
  assert.match(copySrc, /פתיחת כרטיס לקוח/);
  assert.match(copySrc, /Open task/);
  assert.match(copySrc, /פתיחת משימה/);
  assert.doesNotMatch(modalSrc, /slice\(0,\s*pageSize\)/);
});
