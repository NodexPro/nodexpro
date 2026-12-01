import { useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import {
  formatClientOperationsOperationalPeriodTabLabel,
  isClientOperationsOperationalPeriodKey,
} from '../../lib/client-operations-operational-period-label.pure';

export type ClientOperationsWorkYearOption = {
  year: number;
  landing_period_key: string;
};

export type ClientOperationsWorkYearChrome = {
  selected_year: number;
  opened_years: ClientOperationsWorkYearOption[];
  next_openable_year: number | null;
  can_open_next_year: boolean;
  work_start_period_key: string | null;
  work_start_configured: boolean;
};

export type ClientOperationsPeriodSheetTabsProps = {
  availablePeriods: string[];
  selectedPeriodKey: string | null;
  defaultPeriodKey: string | null;
  workYear?: ClientOperationsWorkYearChrome | null;
  disabled?: boolean;
  canOpenWorkYear?: boolean;
  onSelectPeriod: (operationalPeriodKey: string) => void;
  onOpenWorkYear?: (workYear: number) => void;
  /** Existing period control rendered beside the month tabs. Presentation only. */
  trailing?: ReactNode;
};

/**
 * Excel-style operational period sheet tabs.
 * Renders backend available_periods for the selected work year only.
 * + opens a compact work-year dialog (named command on the parent).
 */
export function ClientOperationsPeriodSheetTabs(props: ClientOperationsPeriodSheetTabsProps) {
  const {
    availablePeriods,
    selectedPeriodKey,
    defaultPeriodKey,
    workYear,
    disabled,
    canOpenWorkYear,
    onSelectPeriod,
    onOpenWorkYear,
    trailing,
  } = props;
  const { t } = useI18n();
  const [plusOpen, setPlusOpen] = useState(false);
  const [pendingYear, setPendingYear] = useState<number | null>(workYear?.next_openable_year ?? null);

  const tabs = useMemo(() => {
    const keys = availablePeriods.filter(isClientOperationsOperationalPeriodKey);
    const ordered = [...keys].sort((a, b) => a.localeCompare(b));
    return ordered;
  }, [availablePeriods]);

  const openedYears = workYear?.opened_years ?? [];
  const selectedYear = workYear?.selected_year ?? null;
  const nextYear = workYear?.next_openable_year ?? null;
  const canSubmitYear =
    Boolean(canOpenWorkYear) &&
    pendingYear != null &&
    nextYear != null &&
    pendingYear === nextYear &&
    Boolean(onOpenWorkYear);

  const openPlus = () => {
    setPendingYear(nextYear);
    setPlusOpen(true);
  };

  const submitOpenYear = () => {
    if (!canSubmitYear || pendingYear == null || !onOpenWorkYear) return;
    setPlusOpen(false);
    onOpenWorkYear(pendingYear);
  };

  return (
    <div className="nx-co-sheet__period-tabs" data-testid="client-operations-period-tabs">
      {openedYears.length ? (
        <label className="nx-co-sheet__work-year">
          <span className="nx-co-sheet__work-year-label">{t('clientOperations.periods.workYear')}</span>
          <select
            className="nx-co-sheet__work-year-select"
            value={selectedYear ?? ''}
            disabled={disabled || openedYears.length < 2}
            aria-label={t('clientOperations.periods.workYear')}
            data-testid="client-operations-work-year-select"
            onChange={(event) => {
              const year = Number(event.target.value);
              const option = openedYears.find((item) => item.year === year);
              if (!option?.landing_period_key) return;
              onSelectPeriod(option.landing_period_key);
            }}
          >
            {openedYears.map((item) => (
              <option key={item.year} value={item.year}>
                {item.year}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="nx-co-sheet__period-tabs-scroll" role="tablist" aria-label={t('clientOperations.periods.aria')}>
        {tabs.map((key) => {
          const active = key === selectedPeriodKey;
          // Backend default_period_key = current working period (no FE calendar math).
          const isCurrentWorkingPeriod = Boolean(defaultPeriodKey) && key === defaultPeriodKey;
          const tabClass = [
            'nx-co-sheet__period-tab',
            active ? 'is-active' : '',
            isCurrentWorkingPeriod ? 'is-current-working-period' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              data-selected={active ? 'true' : 'false'}
              data-current-working-period={isCurrentWorkingPeriod ? 'true' : 'false'}
              className={tabClass}
              disabled={disabled || active}
              onClick={() => onSelectPeriod(key)}
              title={key}
            >
              {formatClientOperationsOperationalPeriodTabLabel(key)}
            </button>
          );
        })}
        <button
          type="button"
          className="nx-co-sheet__period-tab nx-co-sheet__period-tab--plus"
          disabled={disabled || !canOpenWorkYear}
          aria-label={t('clientOperations.periods.openYear')}
          title={t('clientOperations.periods.openYearTitle')}
          data-testid="client-operations-open-work-year"
          onClick={openPlus}
        >
          +
        </button>
      </div>
      {trailing ? <div className="nx-co-sheet__period-tabs-extra">{trailing}</div> : null}

      {plusOpen ? (
        <div
          className="nx-co-sheet__period-opener"
          role="dialog"
          aria-label={t('clientOperations.periods.openNewWorkYear')}
          data-testid="client-operations-open-work-year-dialog"
        >
          <div className="nx-co-sheet__period-opener-title">{t('clientOperations.periods.openNewWorkYear')}</div>
          <label className="nx-co-sheet__period-opener-field">
            <span>{t('clientOperations.periods.year')}</span>
            <select
              value={pendingYear ?? ''}
              onChange={(e) => setPendingYear(Number(e.target.value))}
              aria-label={t('clientOperations.periods.year')}
              data-testid="client-operations-open-work-year-select"
            >
              {nextYear != null ? <option value={nextYear}>{nextYear}</option> : null}
            </select>
          </label>
          <div className="nx-co-sheet__period-opener-actions">
            <button type="button" className="nx-co-sheet__btn" onClick={() => setPlusOpen(false)}>
              {t('clientOperations.close')}
            </button>
            <button
              type="button"
              className="nx-co-sheet__btn is-active"
              onClick={submitOpenYear}
              disabled={!canSubmitYear}
            >
              {t('clientOperations.periods.open')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
