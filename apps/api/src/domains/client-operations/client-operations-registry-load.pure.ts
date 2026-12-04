/**
 * Client Operations registry load helpers.
 * Period identity is owned by client-operations-reporting-period-identity.pure.
 * This file re-exports the canonical resolver so existing loaders stay on one path.
 */

export {
  REGISTRY_DASHBOARD_YEAR_OBLIGATION_TYPES,
  buildClientObligationsRegistryOrFilter,
  expandOperationalPeriodKeysForObligationLoad,
  isCompositeObligationPeriodKey,
  isObligationLoadPeriodKey,
  isRegistryDashboardYearObligationType,
  shiftOperationalPeriodKey,
  shouldKeepObligationFactForRegistryDashboard,
  vatBimonthlyPairPeriodKeyForMonth,
  incomeTaxDeductionsRangePeriodKeysForMonth,
} from './client-operations-reporting-period-identity.pure.js';
