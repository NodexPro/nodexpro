import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import {
  buildClientOperationsOperationalPeriodKey,
  formatClientOperationsOperationalPeriodTabLabel,
  isClientOperationsOperationalPeriodKey,
  parseClientOperationsOperationalPeriodKey,
} from '../../lib/client-operations-operational-period-label.pure';

export type ClientOperationsWorkYearOption = {
  year: number;
  landing_period_key: string;
};

export type ClientOperationsWorkYearPlusAction = 'set_office_work_start' | 'open_work_year';

export type ClientOperationsWorkYearChrome = {
  selected_year: number;
  opened_years: ClientOperationsWorkYearOption[];
  next_openable_year: number | null;
  can_open_next_year: boolean;
  work_start_period_key: string | null;
  work_start_configured: boolean;
  needs_work_start: boolean;
  plus_action: ClientOperationsWorkYearPlusAction | null;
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
  onSetOfficeWorkStart?: (workStartPeriodKey: string) => void;
  /** Existing period control rendered beside the month tabs. Presentation only. */
  trailing?: ReactNode;
};

const WORK_START_MONTHS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] as const;

/**
 * Excel-style operational period sheet tabs.
 * Renders backend available_periods for the selected work year only.
 * + opens either the first-open month+year command or the next-year command.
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
    onSetOfficeWorkStart,
    trailing,
  } = props;
  const { t } = useI18n();
  const plusAction = workYear?.plus_action ?? null;
  const needsWorkStart = plusAction === 'set_office_work_start';
  const seed = parseClientOperationsOperationalPeriodKey(defaultPeriodKey ?? '') ??
    (workYear?.selected_year
      ? { year: workYear.selected_year, month: 1 }
      : null);
  const [plusOpen, setPlusOpen] = useState(needsWorkStart);
  const [pendingYear, setPendingYear] = useState<number | null>(
    needsWorkStart ? seed?.year ?? workYear?.selected_year ?? null : workYear?.next_openable_year ?? null,
  );
  const [pendingMonth, setPendingMonth] = useState<number>(seed?.month ?? 1);

  useEffect(() => {
    if (needsWorkStart) {
      setPlusOpen(true);
      setPendingYear(seed?.year ?? workYear?.selected_year ?? null);
      setPendingMonth(seed?.month ?? 1);
      return;
    }
    setPendingYear(workYear?.next_openable_year ?? null);
  }, [needsWorkStart, seed?.year, seed?.month, workYear?.selected_year, workYear?.next_openable_year]);

  const tabs = useMemo(() => {
    const keys = availablePeriods.filter(isClientOperationsOperationalPeriodKey);
    const ordered = [...keys].sort((a, b) => a.localeCompare(b));
    return ordered;
  }, [availablePeriods]);

  const openedYears = workYear?.opened_years ?? [];
  const selectedYear = workYear?.selected_year ?? null;
  const nextYear = workYear?.next_openable_year ?? null;
  const pendingStartKey =
    pendingYear != null ? buildClientOperationsOperationalPeriodKey(pendingMonth, pendingYear) : null;
  const canSubmitStart =
    Boolean(canOpenWorkYear) && needsWorkStart && Boolean(pendingStartKey) && Boolean(onSetOfficeWorkStart);
  const canSubmitYear =
    Boolean(canOpenWorkYear) &&
    !needsWorkStart &&
    pendingYear != null &&
    nextYear != null &&
    pendingYear === nextYear &&
    Boolean(onOpenWorkYear);

  const openPlus = () => {
    if (needsWorkStart) {
      setPendingYear(seed?.year ?? workYear?.selected_year ?? null);
      setPendingMonth(seed?.month ?? 1);
    } else {
      setPendingYear(nextYear);
    }
    setPlusOpen(true);
  };

  const submitOpenYear = () => {
    if (!canSubmitYear || pendingYear == null || !onOpenWorkYear) return;
    setPlusOpen(false);
    onOpenWorkYear(pendingYear);
  };

  const submitWorkStart = () => {
    if (!canSubmitStart || !pendingStartKey || !onSetOfficeWorkStart) return;
    setPlusOpen(false);
    onSetOfficeWorkStart(pendingStartKey);
  };

  const dialogTitle = needsWorkStart
    ? t('clientOperations.periods.setWorkStartTitle')
    : t('clientOperations.periods.openNewWorkYear');
  const plusLabel = needsWorkStart
    ? t('clientOperations.periods.setWorkStart')
    : t('clientOperations.periods.openYear');
  const plusTitle = needsWorkStart
    ? t('clientOperations.periods.setWorkStartTitle')
    : t('clientOperations.periods.openYearTitle');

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
          aria-label={plusLabel}
          title={plusTitle}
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
          aria-label={dialogTitle}
          data-testid={
            needsWorkStart
              ? 'client-operations-set-work-start-dialog'
              : 'client-operations-open-work-year-dialog'
          }
        >
          <div className="nx-co-sheet__period-opener-title">{dialogTitle}</div>
          {needsWorkStart ? (
            <>
              <label className="nx-co-sheet__period-opener-field">
                <span>{t('clientOperations.periods.month')}</span>
                <select
                  value={pendingMonth}
                  onChange={(e) => setPendingMonth(Number(e.target.value))}
                  aria-label={t('clientOperations.periods.month')}
                  data-testid="client-operations-work-start-month"
                >
                  {WORK_START_MONTHS.map((month) => (
                    <option key={month} value={month}>
                      {String(month).padStart(2, '0')}
                    </option>
                  ))}
                </select>
              </label>
              <label className="nx-co-sheet__period-opener-field">
                <span>{t('clientOperations.periods.year')}</span>
                <input
                  type="number"
                  min={2000}
                  max={2100}
                  value={pendingYear ?? ''}
                  onChange={(e) => setPendingYear(Number(e.target.value))}
                  aria-label={t('clientOperations.periods.year')}
                  data-testid="client-operations-work-start-year"
                />
              </label>
            </>
          ) : (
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
          )}
          <div className="nx-co-sheet__period-opener-actions">
            <button type="button" className="nx-co-sheet__btn" onClick={() => setPlusOpen(false)}>
              {t('clientOperations.close')}
            </button>
            <button
              type="button"
              className="nx-co-sheet__btn is-active"
              onClick={needsWorkStart ? submitWorkStart : submitOpenYear}
              disabled={needsWorkStart ? !canSubmitStart : !canSubmitYear}
            >
              {t('clientOperations.periods.open')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
