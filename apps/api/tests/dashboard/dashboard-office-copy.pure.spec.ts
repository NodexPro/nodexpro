import assert from 'node:assert/strict';
import test from 'node:test';
import { officeCopy, parseDashboardLocale } from '../../src/domains/dashboard/dashboard-office-copy.pure.js';

test('parseDashboardLocale treats Hebrew tags as he and everything else as en', () => {
  assert.equal(parseDashboardLocale('he'), 'he');
  assert.equal(parseDashboardLocale('he-IL'), 'he');
  assert.equal(parseDashboardLocale('en'), 'en');
  assert.equal(parseDashboardLocale(undefined), 'en');
  assert.equal(parseDashboardLocale('fr'), 'en');
});

test('Hebrew expected-fees KPI keeps the product label', () => {
  assert.equal(officeCopy('he').kpi_expected_fees, 'הכנסה חודשית צפויה משכ״ט');
  assert.equal(officeCopy('he').missing_title, 'לקוחות ללא שכ״ט מוגדר');
  assert.equal(officeCopy('en').kpi_expected_fees, 'Expected monthly office fees');
});

test('Hebrew and English V2.1 labels cover churn, breakdown, and missing-agreement copy', () => {
  const he = officeCopy('he');
  const en = officeCopy('en');
  assert.equal(he.kpi_left, 'לקוחות שעזבו');
  assert.equal(en.kpi_left, 'Clients who left');
  assert.equal(he.breakdown_title, 'פירוט שכ״ט חודשי');
  assert.equal(en.breakdown_title, 'Monthly fee breakdown');
  assert.equal(he.cat_no_agreement, 'לא הוגדר הסכם שכ״ט');
  assert.equal(en.cat_no_agreement, 'No fee agreement');
  assert.equal(he.kpi_debtors, 'לקוחות עם חוב למשרד');
  assert.equal(he.kpi_inactive, 'לא פעיל');
  assert.equal(en.kpi_inactive, 'Inactive');
  assert.equal(he.deadlines_overdue_title, 'דיווחים באיחור');
  assert.equal(en.deadlines_overdue_title, 'Overdue reports');
  assert.equal(he.reporting_type_annual, 'דוח שנתי');
  assert.equal(en.reporting_type_annual, 'Annual report');
  assert.equal(he.reporting_col_periods_overdue, 'תקופות באיחור');
  assert.equal(he.reporting_col_reporting_period, 'תקופת דיווח');
  assert.equal(en.reporting_col_reporting_period, 'Reporting period');
  assert.equal(he.reporting_type_vat, 'מע״מ');
  assert.equal(he.reporting_type_income_tax_advances, 'מקדמות מס הכנסה');
  assert.equal(he.reporting_col_tax_year, 'שנת מס');
  assert.equal(he.reporting_col_filing_due, 'מועד הגשה');
  assert.equal(he.reporting_type_ni_deductions, 'ביטוח לאומי ניכויים');
  assert.equal(he.reporting_type_capital, 'הצהרת הון');
  assert.equal(en.reporting_type_capital, 'Capital declaration');
  assert.equal(he.reporting_office_control, 'תאריך יעד מניהול לקוחות');
  assert.equal(en.reporting_office_control, 'Office control date from Client Operations');
  assert.equal(he.reporting_applicability, 'חייב בדיווח לפי הגדרות המס');
  assert.equal(en.reporting_applicability, 'Must file based on tax settings');
  assert.equal(he.attention_missing_docs_unavailable, '');
  assert.doesNotMatch(he.kpi_debtors_secondary, /Accounting Base/);
  assert.equal(he.kpi_new_clients, 'לקוחות חדשים');
  assert.equal(he.kpi_active, 'לקוחות פעילים');
  assert.match(he.kpi_expected_year_unavailable, /אין סכום שנתי מהימן/);
  assert.match(en.historical_unavailable, /Historical fees cannot be reconstructed/);
  assert.equal(he.missing_empty, 'לכל הלקוחות הוגדר שכ״ט');
  assert.equal(he.indicator_zero_fee, 'שכ״ט 0 ₪');
  assert.equal(he.cat_no_agreement, 'לא הוגדר הסכם שכ״ט');
  assert.equal(en.indicator_zero_fee, '₪0 fee');
  assert.equal(en.deadlines_title, 'Upcoming reports');
  assert.equal(he.breakdown_filter_no_fee, 'ללא שכ״ט');
  assert.equal(en.breakdown_filter_no_fee, 'No fee');
  assert.equal(he.breakdown_filter_zero_fee, 'שכ״ט 0 ₪');
  assert.equal(en.breakdown_filter_zero_fee, 'Zero fee');
  assert.equal(he.breakdown_filter_one_time, 'חד-פעמי');
  assert.equal(en.breakdown_filter_one_time, 'One time');
});
