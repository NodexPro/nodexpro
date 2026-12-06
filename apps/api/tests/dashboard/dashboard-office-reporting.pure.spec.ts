import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDashboardReportingSummaries,
  clientAppliesToReportingEntry,
  formatDashboardOperationalTabDisplay,
  groupUpcomingReportingObligations,
  isActiveUpcomingReportingEntry,
  officeControlDeadlineBucket,
  projectDashboardOfficeControlDeadlines,
  reportingTimingStatus,
  type DashboardReportingCategorySummary,
} from '../../src/domains/dashboard/dashboard-office-reporting.pure.js';

function clientsIn(rows: DashboardReportingCategorySummary[], key: string): number {
  return rows.filter((row) => row.category_key === key).reduce((n, row) => n + row.clients_count, 0);
}
import { REPORTING_OBLIGATION_KEYS } from '../../src/domains/country-pack/reporting-calendar.pure.js';

const monthlyRegular = {
  client_id: 'c-monthly',
  display_name: 'Monthly',
  vat_type: 'yes',
  vat_due_type: 'regular',
  vat_frequency: 'monthly',
  income_tax_advance_enabled: false,
  income_tax_advance_frequency: null,
  income_tax_deductions_enabled: false,
  income_tax_deductions_frequency: null,
};

const biMonthlyRegular = {
  ...monthlyRegular,
  client_id: 'c-bimonthly',
  display_name: 'Bi-monthly',
  vat_frequency: 'bi_monthly',
};

const detailedVat = {
  ...monthlyRegular,
  client_id: 'c-pcn',
  display_name: 'PCN',
  vat_due_type: 'pcn',
};

const deductionsMonthly = {
  ...monthlyRegular,
  client_id: 'c-ded',
  display_name: 'Deductions',
  vat_type: 'no',
  vat_due_type: 'not_relevant',
  vat_frequency: 'not_relevant',
  income_tax_deductions_enabled: true,
  income_tax_deductions_frequency: 'monthly',
  income_tax_deductions_file_number: '123456789',
  income_tax_deductions_handling: 'office',
};

const vatEntry = {
  obligation_key: 'vat_regular_income_tax_advances',
  reporting_period_key: '2026-10',
  filing_due_date: '2026-11-15',
};

test('Country Pack calendar keys do not include a fabricated annual-report obligation', () => {
  assert.equal((REPORTING_OBLIGATION_KEYS as readonly string[]).includes('annual_report'), false);
  assert.equal((REPORTING_OBLIGATION_KEYS as readonly string[]).includes('דוח שנתי'), false);
});

test('applicability uses client tax settings and does not assume every client files every report', () => {
  assert.equal(clientAppliesToReportingEntry(monthlyRegular, vatEntry), true);
  assert.equal(clientAppliesToReportingEntry(detailedVat, vatEntry), false);
  assert.equal(
    clientAppliesToReportingEntry(monthlyRegular, {
      obligation_key: 'vat_detailed',
      reporting_period_key: '2026-10',
      filing_due_date: '2026-11-15',
    }),
    false,
  );
  assert.equal(clientAppliesToReportingEntry(detailedVat, {
    obligation_key: 'vat_detailed',
    reporting_period_key: '2026-10',
    filing_due_date: '2026-11-15',
  }), true);
});

test('income-tax deductions apply when enabled with monthly or even-month bi-monthly identity', () => {
  const entry = {
    obligation_key: 'income_tax_deductions',
    reporting_period_key: '2026-10',
    filing_due_date: '2026-11-15',
  };
  assert.equal(clientAppliesToReportingEntry(deductionsMonthly, entry), true);
  assert.equal(
    clientAppliesToReportingEntry(
      { ...deductionsMonthly, income_tax_deductions_frequency: 'bi_monthly' },
      entry,
    ),
    true,
  );
  assert.equal(
    clientAppliesToReportingEntry(
      { ...deductionsMonthly, income_tax_deductions_frequency: 'bi_monthly' },
      { ...entry, reporting_period_key: '2026-09' },
    ),
    false,
  );
  assert.equal(clientAppliesToReportingEntry(monthlyRegular, entry), false);
});

test('income-tax deductions semi_annual attach to June and December tabs only', () => {
  const semi = { ...deductionsMonthly, income_tax_deductions_frequency: 'semi_annual' };
  assert.equal(
    clientAppliesToReportingEntry(semi, {
      obligation_key: 'income_tax_deductions',
      reporting_period_key: '2026-06',
      filing_due_date: '2026-07-15',
    }),
    true,
  );
  assert.equal(
    clientAppliesToReportingEntry(semi, {
      obligation_key: 'income_tax_deductions',
      reporting_period_key: '2026-12',
      filing_due_date: '2027-01-15',
    }),
    true,
  );
  assert.equal(
    clientAppliesToReportingEntry(semi, {
      obligation_key: 'income_tax_deductions',
      reporting_period_key: '2026-01',
      filing_due_date: '2026-01-15',
    }),
    false,
  );
  assert.equal(
    clientAppliesToReportingEntry(semi, {
      obligation_key: 'income_tax_deductions',
      reporting_period_key: '2027-01',
      filing_due_date: '2027-01-15',
    }),
    false,
  );
});

test('bi-monthly VAT clients attach to even pair-end stored periods only', () => {
  assert.equal(clientAppliesToReportingEntry(biMonthlyRegular, vatEntry), true);
  assert.equal(
    clientAppliesToReportingEntry(biMonthlyRegular, { ...vatEntry, reporting_period_key: '2026-09' }),
    false,
  );
});

test('empty vat_due_type is not applicable and is not a regular-calendar fallback', () => {
  assert.equal(
    clientAppliesToReportingEntry({ ...monthlyRegular, vat_due_type: '' }, vatEntry),
    false,
  );
  assert.equal(
    clientAppliesToReportingEntry({ ...monthlyRegular, vat_due_type: null }, vatEntry),
    false,
  );
});

test('income-tax deductions require a file number and exclude טיפול חיצוני', () => {
  const entry = {
    obligation_key: 'income_tax_deductions',
    reporting_period_key: '2026-10',
    filing_due_date: '2026-11-15',
  };
  assert.equal(
    clientAppliesToReportingEntry({ ...deductionsMonthly, income_tax_deductions_file_number: '' }, entry),
    false,
  );
  assert.equal(
    clientAppliesToReportingEntry({ ...deductionsMonthly, income_tax_deductions_handling: 'external' }, entry),
    false,
  );
});

test('upcoming groups use stored filing_due_date, skip past dates, and cap at five', () => {
  const groups = groupUpcomingReportingObligations({
    today: '2026-10-18',
    limit: 5,
    clients: [monthlyRegular, deductionsMonthly, detailedVat],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-09', filing_due_date: '2026-10-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-10', filing_due_date: '2026-11-15' },
      { obligation_key: 'income_tax_deductions', reporting_period_key: '2026-10', filing_due_date: '2026-11-16' },
      { obligation_key: 'vat_detailed', reporting_period_key: '2026-10', filing_due_date: '2026-11-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-12', filing_due_date: '2027-01-15' },
      { obligation_key: 'vat_detailed', reporting_period_key: '2026-11', filing_due_date: '2026-12-16' },
      { obligation_key: 'annual_income_tax_report', reporting_period_key: '2026-12', filing_due_date: '2027-05-31' },
    ],
  });
  assert.equal(groups.length, 5);
  assert.equal(groups.some((g) => g.filing_due_date === '2026-10-17'), false);
  assert.equal(groups.some((g) => g.obligation_key === ('annual_income_tax_report' as never)), false);
  assert.deepEqual(
    groups.map((g) => g.filing_due_date),
    ['2026-11-15', '2026-11-16', '2026-11-17', '2026-12-15', '2026-12-16'],
  );
  assert.deepEqual(groups[0]?.client_ids, ['c-monthly']);
  assert.deepEqual(groups[1]?.client_ids, ['c-ded']);
  assert.deepEqual(groups[2]?.client_ids, ['c-pcn']);
});

test('timing status is derived from the stored due date, not from missing Work Engine tasks', () => {
  assert.equal(reportingTimingStatus('2026-10-17', '2026-10-18'), 'overdue');
  assert.equal(reportingTimingStatus('2026-10-18', '2026-10-18'), 'due_today');
  assert.equal(reportingTimingStatus('2026-11-15', '2026-10-18'), 'upcoming');
});

test('reporting client drill-down requires an ACTIVE stored upcoming calendar row', () => {
  const requested = {
    obligation_key: 'vat_regular_income_tax_advances',
    reporting_period_key: '2026-10',
    filing_due_date: '2026-11-15',
  };
  const active = { ...requested, status: 'active' };
  assert.equal(isActiveUpcomingReportingEntry(active, requested, '2026-10-18'), true);
  assert.equal(isActiveUpcomingReportingEntry({ ...active, status: 'draft' }, requested, '2026-10-18'), false);
  assert.equal(isActiveUpcomingReportingEntry({ ...active, status: 'deprecated' }, requested, '2026-10-18'), false);
  assert.equal(
    isActiveUpcomingReportingEntry(active, { ...requested, filing_due_date: '2026-11-16' }, '2026-10-18'),
    false,
  );
  assert.equal(isActiveUpcomingReportingEntry(active, requested, '2026-11-16'), false);
  assert.equal(isActiveUpcomingReportingEntry(null, requested, '2026-10-18'), false);
});

test('category summary counts unique clients, 60-day upcoming, overdue, and excludes filed reports', () => {
  const advanceClient = {
    ...monthlyRegular,
    client_id: 'c-adv',
    display_name: 'Advances',
    vat_type: 'no',
    vat_due_type: 'not_relevant',
    vat_frequency: 'not_relevant',
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
  };
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [monthlyRegular, advanceClient, deductionsMonthly],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-09', filing_due_date: '2026-10-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-10', filing_due_date: '2026-11-15' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-12', filing_due_date: '2027-01-15' },
      { obligation_key: 'income_tax_deductions', reporting_period_key: '2026-10', filing_due_date: '2026-11-16' },
    ],
    filings: [
      { client_id: 'c-monthly', category_key: 'vat', reporting_period_key: '2026-09' },
    ],
  });
  const vatUpcoming = summaries.upcoming.find((row) => row.category_key === 'vat');
  const vatOverdue = summaries.overdue.find((row) => row.category_key === 'vat');
  const advancesUpcoming = summaries.upcoming.find((row) => row.category_key === 'income_tax_advances');
  assert.deepEqual(vatUpcoming?.client_ids, ['c-monthly']);
  assert.equal(vatUpcoming?.nearest_filing_due_date, '2026-11-15');
  assert.equal(vatUpcoming?.nearest_reporting_period_key, '2026-10');
  assert.deepEqual(vatOverdue?.client_ids ?? [], []);
  assert.deepEqual(advancesUpcoming?.client_ids, ['c-adv']);
  assert.equal(clientsIn(summaries.upcoming, 'annual_report'), 0);
  assert.equal(clientsIn(summaries.overdue, 'income_tax_deductions'), 0);
  assert.equal(summaries.upcoming.some((row) => row.nearest_filing_due_date === '2027-01-15'), false);
  assert.equal(vatUpcoming?.facts.every((fact) => fact.filing_due_date === '2026-11-15'), true);
});

test('unknown legal due dates are never overdue and one client is not double-counted', () => {
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [monthlyRegular],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-09', filing_due_date: '2026-10-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-08', filing_due_date: 'not-a-date' },
    ],
  });
  const vatOverdue = summaries.overdue.find((row) => row.category_key === 'vat');
  assert.deepEqual(vatOverdue?.client_ids, ['c-monthly']);
  assert.equal(vatOverdue?.clients_count, 1);
});

test('annual and capital office-control dates use Client Operations instances, not calendar legal due dates', () => {
  const calendarOnly = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [monthlyRegular],
    entries: [
      { obligation_key: 'annual_report', reporting_period_key: '2025', filing_due_date: '2026-05-31' },
      { obligation_key: 'capital_declaration', reporting_period_key: '2025', filing_due_date: '2026-10-01' },
    ],
  });
  assert.equal(clientsIn(calendarOnly.upcoming, 'annual_report'), 0);
  assert.equal(clientsIn(calendarOnly.overdue, 'capital_declaration'), 0);

  const unfiled = projectDashboardOfficeControlDeadlines({
    instances: [
      {
        client_id: 'c-annual',
        category_key: 'annual_report',
        operational_target_date: '2026-10-01',
        status: 'open',
        tax_year: 2025,
      },
      {
        client_id: 'c-capital',
        category_key: 'capital_declaration',
        operational_target_date: '2026-11-01',
        status: 'open',
        instance_id: 'cap-1',
      },
    ],
  });
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [monthlyRegular],
    entries: [
      { obligation_key: 'annual_report', reporting_period_key: '2025', filing_due_date: '2026-05-31' },
    ],
    officeControlDeadlines: unfiled,
  });
  const annualOverdue = summaries.overdue.find((row) => row.category_key === 'annual_report');
  const capitalUpcoming = summaries.upcoming.find((row) => row.category_key === 'capital_declaration');
  assert.deepEqual(annualOverdue?.client_ids, ['c-annual']);
  assert.equal(annualOverdue?.nearest_filing_due_date, '2026-10-01');
  assert.deepEqual(capitalUpcoming?.client_ids, ['c-capital']);
  assert.equal(capitalUpcoming?.nearest_filing_due_date, '2026-11-01');
});

test('office-control missing dates are never overdue and never substituted with a zero deadline', () => {
  assert.equal(officeControlDeadlineBucket(null, '2026-10-18'), null);
  assert.equal(officeControlDeadlineBucket('', '2026-10-18'), null);
  assert.equal(officeControlDeadlineBucket('not-a-date', '2026-10-18'), null);
  assert.equal(officeControlDeadlineBucket('0000-00-00', '2026-10-18'), null);
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: projectDashboardOfficeControlDeadlines({
      instances: [
        {
          client_id: 'c-missing',
          category_key: 'annual_report',
          operational_target_date: null,
          status: 'open',
          tax_year: 2025,
        },
        {
          client_id: 'c-blank',
          category_key: 'capital_declaration',
          operational_target_date: '',
          status: 'open',
          instance_id: 'cap-blank',
        },
      ],
    }),
  });
  assert.equal(clientsIn(summaries.overdue, 'annual_report'), 0);
  assert.equal(clientsIn(summaries.upcoming, 'annual_report'), 0);
  assert.equal(clientsIn(summaries.overdue, 'capital_declaration'), 0);
  assert.equal(clientsIn(summaries.upcoming, 'capital_declaration'), 0);
});

test('office-control overdue is before today; nearest unfiled future date is the upcoming group', () => {
  assert.equal(officeControlDeadlineBucket('2026-10-17', '2026-10-18'), 'overdue');
  assert.equal(officeControlDeadlineBucket('2026-10-18', '2026-10-18'), 'upcoming');
  assert.equal(officeControlDeadlineBucket('2026-12-17', '2026-10-18'), 'upcoming');
  assert.equal(officeControlDeadlineBucket('2026-12-18', '2026-10-18'), 'upcoming');
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: [
      { client_id: 'c-overdue', category_key: 'annual_report', operational_target_date: '2026-10-17', filed: false },
      { client_id: 'c-today', category_key: 'annual_report', operational_target_date: '2026-10-18', filed: false },
      { client_id: 'c-window', category_key: 'annual_report', operational_target_date: '2026-12-17', filed: false },
      { client_id: 'c-later', category_key: 'annual_report', operational_target_date: '2026-12-18', filed: false },
    ],
  });
  assert.deepEqual(summaries.overdue.find((row) => row.category_key === 'annual_report')?.client_ids, ['c-overdue']);
  assert.deepEqual(summaries.upcoming.find((row) => row.category_key === 'annual_report')?.client_ids, ['c-today']);
  assert.equal(summaries.upcoming.find((row) => row.category_key === 'annual_report')?.nearest_filing_due_date, '2026-10-18');
});

test('upcoming keeps one row per category for the nearest due inside the 60-day window', () => {
  const second = { ...monthlyRegular, client_id: 'c-later-vat', display_name: 'Later' };
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [monthlyRegular, second],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-10', filing_due_date: '2026-11-15' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
    ],
    filings: [{ client_id: 'c-later-vat', category_key: 'vat', reporting_period_key: '2026-10' }],
  });
  const vatGroups = summaries.upcoming.filter((row) => row.category_key === 'vat');
  assert.equal(vatGroups.length, 1);
  assert.deepEqual(vatGroups[0]?.client_ids, ['c-monthly']);
  assert.equal(vatGroups[0]?.nearest_filing_due_date, '2026-11-15');
  assert.equal(vatGroups[0]?.nearest_reporting_period_key, '2026-10');
  assert.equal(vatGroups[0]?.facts.every((fact) => fact.filing_due_date === '2026-11-15'), true);
  assert.equal(vatGroups[0]?.facts.some((fact) => fact.client_id === 'c-later-vat'), false);
});

test('overdue keeps one row per category with unique clients and every overdue period in facts', () => {
  const second = { ...monthlyRegular, client_id: 'c-other', display_name: 'Other' };
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-01',
    clients: [monthlyRegular, second],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-09', filing_due_date: '2026-10-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-10', filing_due_date: '2026-11-15' },
    ],
    filings: [{ client_id: 'c-other', category_key: 'vat', reporting_period_key: '2026-09' }],
  });
  const vatOverdue = summaries.overdue.filter((row) => row.category_key === 'vat');
  assert.equal(vatOverdue.length, 1);
  assert.equal(vatOverdue[0]?.nearest_filing_due_date, '2026-10-17');
  assert.equal(vatOverdue[0]?.nearest_reporting_period_key, '2026-09');
  assert.equal(vatOverdue[0]?.clients_count, 2);
  assert.deepEqual(vatOverdue[0]?.client_ids, ['c-monthly', 'c-other']);
  assert.equal(vatOverdue[0]?.facts.length, 3);
  assert.equal(vatOverdue[0]?.facts.filter((fact) => fact.client_id === 'c-monthly').length, 2);
  assert.equal(vatOverdue[0]?.facts.filter((fact) => fact.client_id === 'c-other').length, 1);
});

test('filed office-control reports are excluded from both buckets, including open instances with submitted_on', () => {
  const projected = projectDashboardOfficeControlDeadlines({
    instances: [
      {
        client_id: 'c-completed',
        category_key: 'annual_report',
        operational_target_date: '2026-10-01',
        status: 'completed',
        tax_year: 2024,
      },
      {
        client_id: 'c-submitted',
        category_key: 'annual_report',
        operational_target_date: '2026-11-01',
        status: 'open',
        tax_year: 2025,
      },
      {
        client_id: 'c-capital-filed',
        category_key: 'capital_declaration',
        operational_target_date: '2026-10-01',
        status: 'open',
        instance_id: 'cap-filed',
      },
      {
        client_id: 'c-cancelled',
        category_key: 'annual_report',
        operational_target_date: '2026-10-01',
        status: 'cancelled',
        tax_year: 2023,
      },
    ],
    submissions: [
      {
        client_id: 'c-submitted',
        tab_scope: 'annual_report',
        tax_year: 2025,
        submitted_on: '2026-09-01',
      },
      {
        client_id: 'c-capital-filed',
        tab_scope: 'capital_declaration',
        instance_id: 'cap-filed',
        submitted_on: '2026-09-02',
      },
    ],
  });
  assert.equal(projected.every((row) => row.filed === true || row.client_id === 'c-cancelled'), true);
  const summaries = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: projected,
  });
  assert.equal(clientsIn(summaries.overdue, 'annual_report'), 0);
  assert.equal(clientsIn(summaries.upcoming, 'annual_report'), 0);
  assert.equal(clientsIn(summaries.overdue, 'capital_declaration'), 0);
  assert.equal(clientsIn(summaries.upcoming, 'capital_declaration'), 0);
});

test('changing an office-control date or filing status recalculates unique clients on the next aggregate', () => {
  const before = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: projectDashboardOfficeControlDeadlines({
      instances: [
        {
          client_id: 'c-1',
          category_key: 'annual_report',
          operational_target_date: '2026-10-01',
          status: 'open',
          tax_year: 2025,
        },
        {
          client_id: 'c-1',
          category_key: 'annual_report',
          operational_target_date: '2026-09-01',
          status: 'open',
          tax_year: 2024,
        },
        {
          client_id: 'c-2',
          category_key: 'capital_declaration',
          operational_target_date: '2026-11-01',
          status: 'open',
          instance_id: 'cap-2',
        },
      ],
    }),
  });
  assert.equal(before.overdue.find((row) => row.category_key === 'annual_report')?.clients_count, 1);
  assert.deepEqual(before.overdue.find((row) => row.category_key === 'annual_report')?.client_ids, ['c-1']);
  assert.equal(before.overdue.find((row) => row.category_key === 'annual_report')?.facts.length, 2);
  assert.equal(before.upcoming.find((row) => row.category_key === 'capital_declaration')?.clients_count, 1);
  assert.equal(clientsIn(before.upcoming, 'annual_report'), 0);

  const afterDateChange = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: projectDashboardOfficeControlDeadlines({
      instances: [
        {
          client_id: 'c-1',
          category_key: 'annual_report',
          operational_target_date: '2026-11-10',
          status: 'open',
          tax_year: 2025,
        },
      ],
    }),
  });
  assert.equal(clientsIn(afterDateChange.overdue, 'annual_report'), 0);
  assert.deepEqual(afterDateChange.upcoming.find((row) => row.category_key === 'annual_report')?.client_ids, ['c-1']);

  const afterFiling = buildDashboardReportingSummaries({
    today: '2026-10-18',
    clients: [],
    entries: [],
    officeControlDeadlines: projectDashboardOfficeControlDeadlines({
      instances: [
        {
          client_id: 'c-2',
          category_key: 'capital_declaration',
          operational_target_date: '2026-11-01',
          status: 'completed',
          instance_id: 'cap-2',
        },
      ],
    }),
  });
  assert.equal(clientsIn(afterFiling.upcoming, 'capital_declaration'), 0);
  assert.equal(clientsIn(afterFiling.overdue, 'capital_declaration'), 0);
});

test('operational tab display is MM.YY and dash when there is no month tab', () => {
  assert.equal(formatDashboardOperationalTabDisplay('2026-11'), '11.26');
  assert.equal(formatDashboardOperationalTabDisplay('2026-12'), '12.26');
  assert.equal(formatDashboardOperationalTabDisplay('2027-01'), '01.27');
  assert.equal(formatDashboardOperationalTabDisplay(null), '—');
  assert.equal(formatDashboardOperationalTabDisplay('2025'), '—');
});

test('bi-monthly VAT groups on the even Client Operations tab, not a month range', () => {
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-05',
    clients: [biMonthlyRegular],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-12', filing_due_date: '2027-01-18' },
    ],
  });
  const vatUpcoming = summaries.upcoming.filter((row) => row.category_key === 'vat');
  assert.equal(vatUpcoming.length, 1);
  assert.equal(vatUpcoming[0]?.nearest_reporting_period_key, '2026-12');
  assert.equal(vatUpcoming[0]?.nearest_filing_due_date, '2027-01-18');
  assert.equal(vatUpcoming[0]?.facts[0]?.operational_tab_key, '2026-12');
  assert.equal(vatUpcoming[0]?.facts[0]?.reporting_period_key, '2026-11');
  assert.equal(formatDashboardOperationalTabDisplay(vatUpcoming[0]?.nearest_reporting_period_key), '12.26');
});

test('regular, detailed, monthly and bi-monthly VAT collapse into one upcoming VAT row at the nearest due', () => {
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-05',
    clients: [monthlyRegular, detailedVat, biMonthlyRegular],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
      { obligation_key: 'vat_detailed', reporting_period_key: '2026-11', filing_due_date: '2026-12-23' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-12', filing_due_date: '2027-01-18' },
    ],
  });
  const vatUpcoming = summaries.upcoming.filter((row) => row.category_key === 'vat');
  assert.equal(vatUpcoming.length, 1);
  assert.deepEqual(vatUpcoming[0]?.client_ids, ['c-monthly']);
  assert.equal(vatUpcoming[0]?.nearest_filing_due_date, '2026-12-15');
  assert.equal(vatUpcoming[0]?.nearest_reporting_period_key, '2026-11');
  assert.equal(vatUpcoming[0]?.facts.length, 1);
  assert.equal(vatUpcoming[0]?.facts[0]?.client_id, 'c-monthly');
});

test('income-tax advance frequencies collapse into one upcoming advances row', () => {
  const monthlyAdvance = {
    ...monthlyRegular,
    client_id: 'c-adv-m',
    display_name: 'Adv monthly',
    vat_type: 'no',
    vat_due_type: 'not_relevant',
    vat_frequency: 'not_relevant',
    income_tax_advance_enabled: true,
    income_tax_advance_frequency: 'monthly',
  };
  const biMonthlyAdvance = {
    ...monthlyAdvance,
    client_id: 'c-adv-bi',
    display_name: 'Adv bi',
    income_tax_advance_frequency: 'bi_monthly',
  };
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-05',
    clients: [monthlyAdvance, biMonthlyAdvance],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-12', filing_due_date: '2027-01-18' },
    ],
  });
  const rows = summaries.upcoming.filter((row) => row.category_key === 'income_tax_advances');
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0]?.client_ids, ['c-adv-m']);
  assert.equal(rows[0]?.nearest_filing_due_date, '2026-12-15');
  assert.equal(rows[0]?.nearest_reporting_period_key, '2026-11');
  assert.equal(rows[0]?.facts.every((fact) => fact.filing_due_date === '2026-12-15'), true);
});

test('each reporting block has at most one row per category', () => {
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-05',
    clients: [monthlyRegular, detailedVat, biMonthlyRegular, deductionsMonthly],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-09', filing_due_date: '2026-10-17' },
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
      { obligation_key: 'vat_detailed', reporting_period_key: '2026-11', filing_due_date: '2026-12-23' },
      { obligation_key: 'income_tax_deductions', reporting_period_key: '2026-10', filing_due_date: '2026-11-16' },
      { obligation_key: 'income_tax_deductions', reporting_period_key: '2026-11', filing_due_date: '2026-12-16' },
    ],
    officeControlDeadlines: [
      { client_id: 'c-annual', category_key: 'annual_report', operational_target_date: '2026-10-01', filed: false, tax_year: 2024 },
      { client_id: 'c-annual', category_key: 'annual_report', operational_target_date: '2026-11-01', filed: false, tax_year: 2025 },
      { client_id: 'c-cap', category_key: 'capital_declaration', operational_target_date: '2026-12-20', filed: false, instance_id: 'cap-1' },
    ],
  });
  const upcomingKeys = summaries.upcoming.map((row) => row.category_key);
  const overdueKeys = summaries.overdue.map((row) => row.category_key);
  assert.equal(upcomingKeys.length, new Set(upcomingKeys).size);
  assert.equal(overdueKeys.length, new Set(overdueKeys).size);
  assert.equal(summaries.upcoming.length <= 6, true);
  assert.equal(summaries.overdue.length <= 6, true);
});

test('national insurance has no groups when the Reporting Calendar has no NI rows', () => {
  const niClient = {
    ...monthlyRegular,
    client_id: 'c-ni',
    national_insurance_deductions_file_number: '12345678900',
  };
  const summaries = buildDashboardReportingSummaries({
    today: '2026-12-05',
    clients: [niClient],
    entries: [
      { obligation_key: 'vat_regular_income_tax_advances', reporting_period_key: '2026-11', filing_due_date: '2026-12-15' },
    ],
  });
  assert.equal(clientsIn(summaries.upcoming, 'national_insurance_deductions'), 0);
  assert.equal(summaries.upcoming.some((row) => row.category_key === 'national_insurance_deductions'), false);
});
