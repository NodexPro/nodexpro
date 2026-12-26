import { useEffect, useRef, useState } from 'react';
import { apiJson, userFacingApiMessage } from '../api/client';
import {
  closePreviewTab,
  downloadBlobFile,
  fetchSignedFileBlob,
  isPreviewTabBlocked,
  openBlankPreviewTab,
  showBlobInPreviewTab,
} from '../lib/open-storage-file-blob';
import {
  moduleClientOperationsAnnualCommands,
  moduleClientOperationsAnnualFileOpen,
  moduleClientOperationsAnnualUpload,
} from '../api/endpoints';
import { useAuth } from '../contexts/AuthContext';
import { useI18n } from '../i18n/I18nProvider';
import { fillI18n, localizeSystemLabel } from '../lib/co-display-label.pure';
import {
  annualDocumentListUiScopeKey,
  annualReceivedPeriodKey,
  createSerialAsyncQueue,
  isAnnualDocumentRowBusy,
  isConfirmedAnnualCommandFailure,
  nextExpectedAnnualVersionForScope,
  shouldApplyAnnualReturnedCase,
  shouldSkipUnchangedReceivedToggle,
} from '../lib/client-operations-annual-command-queue.pure';
import {
  beginOptimisticCheckbox,
  canStartOptimisticCheckboxCommand,
  checkboxOptimisticMarkKey,
  dropOptimisticCheckboxesForOtherPeriod,
  resolveOptimisticCheckboxChecked,
  revertOptimisticCheckbox,
  shouldClearOptimisticCheckboxAfterSuccess,
} from '../lib/client-operations-checkbox-optimistic.pure';
import { annualReceivedPendingEntries } from '../lib/client-operations-checkbox-pending-store';
import {
  annualTabVersionFromCase,
  getAnnualYearSnapshot,
  invalidateAnnualYearSnapshotsForClient,
  annualConflictPayloadFromError,
  isAnnualVersionConflict,
  putAnnualYearSnapshot,
  resolveDisplayedAnnualTaxYear,
  shouldApplyAnnualYearPersistResponse,
} from '../lib/client-operations-annual-year-cache.pure';
import { putFileToSignedUploadUrl } from '../lib/document-direct-upload.client';
import type { ClientOperationsCaseResponse } from './ClientWorkspacePanel';
import { displayedPendingIsoDate } from '../lib/client-operations-filing-date-field.pure';
import type { AnnualDocumentRowDto, AnnualSubmissionRowDto, AnnualTabModel } from './annual-tab-types';
import { ClientAnnualClientDocumentListModal } from './client-operations/ClientAnnualClientDocumentListModal';
import {
  ClientOperationsConfirmDialog,
  ClientOperationsPromptDialog,
} from './client-operations/ClientOperationsChromeDialogs';
import { ClientOperationsFilingDateField } from './client-operations/ClientOperationsFilingDateField';
import { WorkspaceNestedDialogClose } from './WorkspaceNestedDialogClose';

function annualDocLabel(t: (key: string) => string, row: AnnualDocumentRowDto, lang: string): string {
  return localizeSystemLabel(t, row.document_name_key, row.document_name_he, lang);
}
import '../styles/nx-annual-report-tab.css';
import '../styles/nx-workspace-annual-tab.css';

const annualPdfListBusyKindByCommand: Record<string, 'email' | 'docflow'> = {
  send_client_document_list_via_email: 'email',
  send_client_document_list_via_docflow: 'docflow',
};

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : '';
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

function IconFolder() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
      <path d="M10 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z" />
    </svg>
  );
}

function IconDocument() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="currentColor" aria-hidden>
      <path d="M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z" />
    </svg>
  );
}

function IconEdit() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden>
      <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zm2.92 2.33H5v-.92l8.06-8.06.92.92L5.92 19.58zM20.71 5.63a1 1 0 0 0 0-1.41L19.78 3.3a1 1 0 0 0-1.41 0l-1.46 1.46 3.75 3.75 1.45-1.88z" />
    </svg>
  );
}

function IconTrash() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden>
      <path d="M6 7h12l-1 14H7L6 7zm3-3h6l1 2h4v2H4V6h4l1-2z" />
    </svg>
  );
}

function IconCalendarSmall() {
  return (
    <svg xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="18"
      height="18"
      className="nx-annual-cal-icon"
      fill="currentColor"
      aria-hidden
    >
      <path d="M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zM5 8V6h14v2H5z" />
    </svg>
  );
}

type SubmissionDialogState =
  | null
  | { mode: 'add' }
  | { mode: 'edit'; row: AnnualSubmissionRowDto };

type UploadTarget = { kind: 'document'; id: string } | { kind: 'submission'; id: string } | null;

type RowFileOp =
  | { kind: 'upload'; progress: number }
  | { kind: 'saving' }
  | { kind: 'remove' }
  | { kind: 'error'; message: string; retry: File; storageKey?: string; uploadSessionId?: string };

export function ClientAnnualReportTab({
  clientId,
  annualTab,
  onCaseUpdated,
  onUnknownCommandReconcile,
}: {
  clientId: string;
  annualTab: AnnualTabModel;
  onCaseUpdated: (next: ClientOperationsCaseResponse) => void;
  onUnknownCommandReconcile?: () => Promise<ClientOperationsCaseResponse>;
}) {
  const { t, lang } = useI18n();
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const auth = useAuth();
  const organizationId = auth.status === 'authenticated' ? auth.me.activeOrganizationId : null;
  const userId = auth.status === 'authenticated' ? auth.me.user.id : null;
  const boardYears = annualTab.filing_years ?? [];
  const olderYears = annualTab.older_tax_years ?? [];
  const extraYears = olderYears.map((year) => year.tax_year);
  const yearViews = annualTab.year_views ?? [];
  const olderYearSelect = annualTab.older_tax_year_select;
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [notesDraft, setNotesDraft] = useState(annualTab.notes_card.notes ?? '');
  const fileRef = useRef<HTMLInputElement>(null);
  const [uploadTarget, setUploadTarget] = useState<UploadTarget>(null);
  const [submissionDlg, setSubmissionDlg] = useState<SubmissionDialogState>(null);
  const [selectedYear, setSelectedYear] = useState<number | null>(() =>
    resolveDisplayedAnnualTaxYear({
      selectedYear: annualTab.working_tax_year ?? null,
      workingTaxYear: annualTab.working_tax_year ?? null,
      boardYears: boardYears.map((year) => year.tax_year),
      extraYears,
    }),
  );
  const [archiveOpenKey, setArchiveOpenKey] = useState<string | null>(null);
  const [pendingDueDate, setPendingDueDate] = useState<string | null>(null);
  const [historyOpenKey, setHistoryOpenKey] = useState<string | null>(null);
  const [clientListThreadId, setClientListThreadId] = useState('');
  const [pdfListOpen, setPdfListOpen] = useState(false);
  const [pdfListBusy, setPdfListBusy] = useState(false);
  const [pdfListBusyKind, setPdfListBusyKind] = useState<'generate' | 'email' | 'docflow' | 'preview' | null>(null);
  const [pdfListBusyLabel, setPdfListBusyLabel] = useState('');
  const [pdfListStatus, setPdfListStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const pdfListLockRef = useRef(false);
  const [namePrompt, setNamePrompt] = useState<
    { kind: 'add' } | { kind: 'rename'; rowId: string; name: string } | null
  >(null);
  const [confirmDlg, setConfirmDlg] = useState<
    { kind: 'delete-row'; rowId: string } | { kind: 'delete-submission'; submissionId: string } | null
  >(null);
  const [rowFileOps, setRowFileOps] = useState<Record<string, RowFileOp>>({});
  const [receivedPendingTick, setReceivedPendingTick] = useState(0);
  const pendingReceivedKeysRef = useRef(new Set<string>());
  const enqueueAnnualWrite = useRef(createSerialAsyncQueue()).current;
  const capitalDateGenRef = useRef(0);
  const [yearPersistPending, setYearPersistPending] = useState(false);
  const yearCacheRef = useRef(new Map<string, (typeof yearViews)[number]>());
  const persistGenRef = useRef(0);
  const persistInFlightRef = useRef(false);
  const pendingPersistYearRef = useRef<number | null>(null);
  const selectedYearRef = useRef<number | null>(null);
  const workingYearRef = useRef(annualTab.working_tax_year ?? null);
  const expectedVersionRef = useRef(annualTab.read_model_version);
  const documentListCommandEpochRef = useRef(0);
  const tabInstanceAliveRef = useRef(true);
  const issuedAnnualCommandRef = useRef<{ scopeKey: string; epoch: number } | null>(null);
  const documentListScopeKey = annualDocumentListUiScopeKey({
    organizationId,
    clientId,
    tabKey: annualTab.tab_key,
    taxYear: annualTab.working_tax_year ?? null,
    capitalPeriodKey: annualTab.capital_workspace?.working_panel.operational_period_key ?? null,
  });
  const documentListScopeKeyRef = useRef(documentListScopeKey);

  useEffect(() => {
    setNotesDraft(annualTab.notes_card.notes ?? '');
  }, [annualTab.read_model_version, annualTab.notes_card.notes]);

  useEffect(() => {
    const next = nextExpectedAnnualVersionForScope({
      scopeKey: documentListScopeKey,
      previousScopeKey: documentListScopeKeyRef.current,
      currentExpected: expectedVersionRef.current,
      incomingVersion: annualTab.read_model_version,
    });
    documentListScopeKeyRef.current = next.scopeKey;
    expectedVersionRef.current = next.expected;
    workingYearRef.current = annualTab.working_tax_year ?? workingYearRef.current;
  }, [annualTab.read_model_version, annualTab.working_tax_year, documentListScopeKey]);

  useEffect(() => {
    tabInstanceAliveRef.current = true;
    workingYearRef.current = annualTab.working_tax_year ?? null;
    expectedVersionRef.current = annualTab.read_model_version;
    documentListScopeKeyRef.current = documentListScopeKey;
    const nextPeriodKey = annualReceivedPeriodKey({
      clientId,
      tabKey: annualTab.tab_key,
      taxYear: annualTab.working_tax_year ?? null,
    });
    if (dropOptimisticCheckboxesForOtherPeriod(annualReceivedPendingEntries(), nextPeriodKey)) {
      pendingReceivedKeysRef.current.clear();
      setReceivedPendingTick(Date.now());
    }
    setPendingDueDate(null);
    setHistoryOpenKey(null);
    setPdfListOpen(false);
    setPdfListBusy(false);
    setPdfListBusyKind(null);
    setPdfListBusyLabel('');
    setPdfListStatus(null);
    setClientListThreadId('');
    pdfListLockRef.current = false;
    setSelectedYear(
      resolveDisplayedAnnualTaxYear({
        selectedYear: null,
        workingTaxYear: annualTab.working_tax_year ?? null,
        boardYears: (annualTab.filing_years ?? []).map((year) => year.tax_year),
        extraYears: (annualTab.older_tax_years ?? []).map((year) => year.tax_year),
      }),
    );
    return () => {
      tabInstanceAliveRef.current = false;
      documentListCommandEpochRef.current += 1;
      issuedAnnualCommandRef.current = null;
    };
  }, [clientId, annualTab.tab_key, documentListScopeKey]);

  useEffect(() => {
    const confirmed = annualTab.assigned_due_date ?? '';
    if (pendingDueDate != null && pendingDueDate === confirmed) {
      setPendingDueDate(null);
    }
  }, [annualTab.assigned_due_date, annualTab.read_model_version, pendingDueDate]);

  useEffect(() => {
    setSelectedYear((current) =>
      resolveDisplayedAnnualTaxYear({
        selectedYear: current,
        workingTaxYear: annualTab.working_tax_year ?? null,
        boardYears: (annualTab.filing_years ?? []).map((year) => year.tax_year),
        extraYears: (annualTab.older_tax_years ?? []).map((year) => year.tax_year),
      }),
    );
  }, [annualTab.working_tax_year, annualTab.filing_years, annualTab.older_tax_years]);

  useEffect(() => {
    invalidateAnnualYearSnapshotsForClient(yearCacheRef.current, { organizationId, clientId });
    for (const view of annualTab.year_views ?? []) {
      putAnnualYearSnapshot(
        yearCacheRef.current,
        {
          organizationId,
          clientId,
          taxYear: view.tax_year,
          aggregateVersion: annualTab.read_model_version,
        },
        view,
      );
    }
  }, [organizationId, clientId, annualTab.read_model_version, annualTab.year_views]);

  const displayedYear = resolveDisplayedAnnualTaxYear({
    selectedYear,
    workingTaxYear: annualTab.working_tax_year ?? null,
    boardYears: boardYears.map((year) => year.tax_year),
    extraYears,
  });
  selectedYearRef.current = displayedYear;
  void receivedPendingTick;
  const receivedPeriodKey = annualReceivedPeriodKey({
    clientId,
    tabKey: annualTab.tab_key,
    taxYear: displayedYear,
  });
  const isAnnualBoard = annualTab.tab_key === 'annual_report';
  const yearView =
    yearViews.find((view) => view.tax_year === displayedYear) ??
    (displayedYear != null
      ? getAnnualYearSnapshot(yearCacheRef.current, {
          organizationId,
          clientId,
          taxYear: displayedYear,
          aggregateVersion: annualTab.read_model_version,
        })
      : null);
  const yearContentPending = Boolean(
    isAnnualBoard && displayedYear != null && !yearView,
  ) || Boolean(
    displayedYear != null &&
      yearView?.visibility.show_working_checklist &&
      (yearView.documents_table.rows?.length ?? 0) === 0 &&
      yearPersistPending &&
      displayedYear !== annualTab.working_tax_year,
  );

  const applyReturnedVersion = (out: ClientOperationsCaseResponse) => {
    const nextVersion = annualTabVersionFromCase(out, annualTab.tab_key);
    const next = nextExpectedAnnualVersionForScope({
      scopeKey: documentListScopeKey,
      previousScopeKey: documentListScopeKeyRef.current,
      currentExpected: expectedVersionRef.current,
      incomingVersion: nextVersion,
    });
    documentListScopeKeyRef.current = next.scopeKey;
    expectedVersionRef.current = next.expected;
  };

  const beginAnnualCommandContext = () => {
    const command = {
      scopeKey: documentListScopeKeyRef.current,
      epoch: documentListCommandEpochRef.current,
    };
    issuedAnnualCommandRef.current = command;
    return command;
  };

  const applyReturnedCase = (out: ClientOperationsCaseResponse): boolean => {
    const command = issuedAnnualCommandRef.current;
    const nextVersion = annualTabVersionFromCase(out, annualTab.tab_key);
    if (
      !shouldApplyAnnualReturnedCase({
        returnedClientId: out.client?.id,
        viewedClientId: clientId,
        returnedVersion: nextVersion,
        currentVersion: expectedVersionRef.current,
        commandScopeKey: command?.scopeKey ?? documentListScopeKeyRef.current,
        viewedScopeKey: documentListScopeKeyRef.current,
        commandEpoch: command?.epoch,
        viewedEpoch: documentListCommandEpochRef.current,
        tabInstanceAlive: tabInstanceAliveRef.current,
      })
    ) {
      return false;
    }
    applyReturnedVersion(out);
    onCaseUpdated(out);
    return true;
  };

  const sendAnnualCommand = async (
    type: string,
    payload: Record<string, unknown>,
  ): Promise<ClientOperationsCaseResponse> => {
    const body = () =>
      JSON.stringify({
        type,
        payload,
        expected_version: expectedVersionRef.current,
        tab_scope: annualTab.tab_key,
      });
    try {
      return await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAnnualCommands(clientId), {
        method: 'POST',
        body: body(),
      });
    } catch (attachErr) {
      if (!isAnnualVersionConflict(attachErr)) throw attachErr;
      const conflictPayload = annualConflictPayloadFromError(attachErr);
      const refreshed = conflictPayload.caseBody as ClientOperationsCaseResponse | null;
      if (!refreshed) throw attachErr;
      applyReturnedCase(refreshed);
      if (!conflictPayload.can_retry || annualTabVersionFromCase(refreshed, annualTab.tab_key) == null) {
        throw attachErr;
      }
      return await apiJson<ClientOperationsCaseResponse>(moduleClientOperationsAnnualCommands(clientId), {
        method: 'POST',
        body: body(),
      });
    }
  };

  const postAnnualCommand = async (
    type: string,
    payload: Record<string, unknown>,
  ): Promise<ClientOperationsCaseResponse> => {
    const command = beginAnnualCommandContext();
    return enqueueAnnualWrite(() => {
      issuedAnnualCommandRef.current = command;
      return sendAnnualCommand(type, payload);
    });
  };

  const postCmd = async (type: string, payload: Record<string, unknown>) => {
    setBusy(true);
    setErr('');
    try {
      const out = await postAnnualCommand(type, payload);
      applyReturnedCase(out);
    } catch (e) {
      setErr(userFacingApiMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleReceived = async (rowId: string, currentReceived: boolean, nextReceived: boolean) => {
    if (shouldSkipUnchangedReceivedToggle(currentReceived, nextReceived)) return;
    const periodKey = annualReceivedPeriodKey({
      clientId,
      tabKey: annualTab.tab_key,
      taxYear: selectedYearRef.current,
    });
    const markKey = checkboxOptimisticMarkKey(clientId, `annual-doc:${rowId}`, periodKey, {
      userId,
      organizationId,
    });
    if (!canStartOptimisticCheckboxCommand(pendingReceivedKeysRef.current, markKey)) return;
    const entry = beginOptimisticCheckbox(annualReceivedPendingEntries(), {
      markKey,
      periodKey,
      value: nextReceived,
    });
    if (!entry) return;
    const startedForClientId = clientId;
    pendingReceivedKeysRef.current.add(markKey);
    setReceivedPendingTick(Date.now());
    setErr('');
    try {
      const out = await postAnnualCommand('toggle_annual_document_received', {
        row_id: rowId,
        received: nextReceived,
      });
      if (
        shouldClearOptimisticCheckboxAfterSuccess({
          entry: annualReceivedPendingEntries().get(markKey),
          seq: entry.seq,
        })
      ) {
        annualReceivedPendingEntries().delete(markKey);
      }
      pendingReceivedKeysRef.current.delete(markKey);
      setReceivedPendingTick(Date.now());
      if (startedForClientId !== clientId) return;
      applyReturnedCase(out);
    } catch (e) {
      pendingReceivedKeysRef.current.delete(markKey);
      if (isConfirmedAnnualCommandFailure(e)) {
        revertOptimisticCheckbox(annualReceivedPendingEntries(), markKey, entry.seq);
        setReceivedPendingTick(Date.now());
        setErr(userFacingApiMessage(e));
        return;
      }
      try {
        if (!onUnknownCommandReconcile) throw new Error('missing_case_reconcile');
        const refreshed = await onUnknownCommandReconcile();
        if (
          shouldClearOptimisticCheckboxAfterSuccess({
            entry: annualReceivedPendingEntries().get(markKey),
            seq: entry.seq,
          })
        ) {
          annualReceivedPendingEntries().delete(markKey);
        }
        setReceivedPendingTick(Date.now());
        if (startedForClientId === clientId) applyReturnedCase(refreshed);
      } catch {
        revertOptimisticCheckbox(annualReceivedPendingEntries(), markKey, entry.seq);
        setReceivedPendingTick(Date.now());
      }
      setErr(t('clientOperations.saveOutcomeUnknown'));
    }
  };

  const runPdfListCommand = async (
    type: string,
    payload: Record<string, unknown>,
  ): Promise<ClientOperationsCaseResponse | null> => {
    if (pdfListLockRef.current) return null;
    pdfListLockRef.current = true;
    const command = beginAnnualCommandContext();
    const busyKind = annualPdfListBusyKindByCommand[type] ?? 'generate';
    setPdfListBusy(true);
    setPdfListBusyKind(busyKind);
    setPdfListBusyLabel(
      busyKind === 'email'
        ? t('clientOperations.annual.sendingEmail')
        : busyKind === 'docflow'
          ? t('clientOperations.annual.clientDocumentListSend')
          : t('clientOperations.annual.clientDocumentListGenerate'),
    );
    setPdfListStatus(null);
    setErr('');
    try {
      const out = await postAnnualCommand(type, payload);
      const applied = applyReturnedCase(out);
      if (!applied || command.epoch !== documentListCommandEpochRef.current) return null;
      if (busyKind === 'email') {
        setPdfListStatus({ kind: 'ok', text: t('clientOperations.annual.emailSent') });
      }
      return out;
    } catch (e) {
      if (command.epoch !== documentListCommandEpochRef.current) return null;
      const message = userFacingApiMessage(e);
      setErr(message);
      setPdfListStatus({ kind: 'err', text: message });
      return null;
    } finally {
      if (command.epoch === documentListCommandEpochRef.current) {
        pdfListLockRef.current = false;
        setPdfListBusy(false);
        setPdfListBusyKind(null);
        setPdfListBusyLabel('');
      }
    }
  };

  const assignCapitalDueDate = async (iso: string) => {
    if (!iso || iso === (annualTab.assigned_due_date ?? '') && pendingDueDate == null) return;
    const gen = ++capitalDateGenRef.current;
    setPendingDueDate(iso);
    setErr('');
    try {
      const out = await postAnnualCommand('set_capital_declaration_operational_target_date', {
        operational_target_date: iso,
        operational_period_key: annualTab.capital_workspace?.working_panel.operational_period_key,
      });
      if (gen !== capitalDateGenRef.current) return;
      applyReturnedCase(out);
    } catch (e) {
      if (gen !== capitalDateGenRef.current) return;
      setPendingDueDate(null);
      setErr(userFacingApiMessage(e));
    }
  };

  const persistWorkingYear = (taxYear: number) => {
    pendingPersistYearRef.current = taxYear;
    setYearPersistPending(true);
    const run = async () => {
      if (persistInFlightRef.current) return;
      const nextYear = pendingPersistYearRef.current;
      if (nextYear == null) {
        setYearPersistPending(false);
        return;
      }
      if (nextYear === workingYearRef.current) {
        pendingPersistYearRef.current = null;
        setYearPersistPending(false);
        return;
      }
      pendingPersistYearRef.current = null;
      persistInFlightRef.current = true;
      const generation = ++persistGenRef.current;
      try {
        const out = await postAnnualCommand('select_annual_working_tax_year', { tax_year: nextYear });
        applyReturnedVersion(out);
        workingYearRef.current = nextYear;
        const apply = shouldApplyAnnualYearPersistResponse({
          selectedYear: selectedYearRef.current,
          persistedYear: nextYear,
          pendingYear: pendingPersistYearRef.current,
          persistGeneration: persistGenRef.current,
          responseGeneration: generation,
        });
        if (apply && tabInstanceAliveRef.current) onCaseUpdated(out);
      } catch (e) {
        if (generation === persistGenRef.current) setErr(userFacingApiMessage(e));
      } finally {
        persistInFlightRef.current = false;
        if (pendingPersistYearRef.current != null) {
          void run();
        } else {
          setYearPersistPending(false);
        }
      }
    };
    void run();
  };

  const selectYearTab = (taxYear: number, canSelect: boolean) => {
    setSelectedYear(taxYear);
    selectedYearRef.current = taxYear;
    setErr('');
    if (!canSelect) return;
    if (taxYear === workingYearRef.current) return;
    persistWorkingYear(taxYear);
  };

  const openFile = (fileAssetId: string, download = false, filename?: string) => {
    setErr('');
    const previewTab = download ? null : openBlankPreviewTab();
    if (!download && isPreviewTabBlocked(previewTab)) {
      setErr(t('clientOperations.documents.previewBlocked'));
      return;
    }
    void (async () => {
      try {
        const { url } = await apiJson<{ url: string }>(
          `${moduleClientOperationsAnnualFileOpen(clientId, fileAssetId)}?tab_scope=${annualTab.tab_key}`,
          { method: 'GET' },
        );
        if (!url) {
          closePreviewTab(previewTab);
          setErr(t('clientOperations.documents.fileUnavailable'));
          return;
        }
        const blob = await fetchSignedFileBlob(url, filename);
        if (download) {
          downloadBlobFile(blob, filename || 'document');
          return;
        }
        if (!previewTab || isPreviewTabBlocked(previewTab)) {
          setErr(t('clientOperations.documents.previewBlocked'));
          return;
        }
        showBlobInPreviewTab(previewTab, blob);
      } catch (e) {
        closePreviewTab(previewTab);
        const unavailable =
          e instanceof TypeError || (e instanceof Error && e.message === 'file_unavailable');
        setErr(unavailable ? t('clientOperations.documents.fileUnavailable') : userFacingApiMessage(e));
      }
    })();
  };

  const pickFileForRow = (rowId: string) => {
    if (isAnnualDocumentRowBusy({
      uploadPending: rowFileOps[rowId]?.kind === 'upload',
      removePending: rowFileOps[rowId]?.kind === 'remove',
    })) {
      return;
    }
    setUploadTarget({ kind: 'document', id: rowId });
    fileRef.current?.click();
  };

  const pickFileForSubmission = (submissionId: string) => {
    setUploadTarget({ kind: 'submission', id: submissionId });
    fileRef.current?.click();
  };

  const setRowFileOp = (id: string, op: RowFileOp | null) => {
    setRowFileOps((current) => {
      if (!op) {
        if (!(id in current)) return current;
        const next = { ...current };
        delete next[id];
        return next;
      }
      return { ...current, [id]: op };
    });
  };

  const completeDirectUpload = async (
    target: Exclude<UploadTarget, null>,
    file: File,
    storageKey: string,
    uploadSessionId: string,
  ) => {
    const out = await sendAnnualCommand('complete_annual_document_direct_upload', {
      storage_key: storageKey,
      upload_session_id: uploadSessionId,
      file_name: file.name,
      mime_type: file.type || null,
      ...(target.kind === 'document' ? { row_id: target.id } : { submission_id: target.id }),
    });
    applyReturnedCase(out);
  };

  const fallbackBase64Upload = async (target: Exclude<UploadTarget, null>, file: File) => {
    const rowKey = target.id;
    setRowFileOp(rowKey, { kind: 'upload', progress: 0.15 });
    const file_base64 = await fileToBase64(file);
    const { file_asset_id } = await apiJson<{ file_asset_id: string }>(
      moduleClientOperationsAnnualUpload(clientId),
      {
        method: 'POST',
        body: JSON.stringify({
          file_name: file.name,
          mime_type: file.type || null,
          file_base64,
          tab_scope: annualTab.tab_key,
        }),
      },
    );
    setRowFileOp(rowKey, { kind: 'saving' });
    const commandType =
      target.kind === 'document' ? 'attach_annual_document_file' : 'attach_annual_submission_file';
    const payload =
      target.kind === 'document' ? { row_id: target.id, file_asset_id } : { submission_id: target.id, file_asset_id };
    const out = await sendAnnualCommand(commandType, payload);
    applyReturnedCase(out);
  };

  const attachUploadedFile = async (
    target: Exclude<UploadTarget, null>,
    file: File,
    existing?: { storageKey?: string; uploadSessionId?: string },
  ) => {
    beginAnnualCommandContext();
    const rowKey = target.id;
    setErr('');
    setRowFileOp(rowKey, { kind: 'upload', progress: existing?.storageKey ? 0.9 : 0 });
    let storageKey = existing?.storageKey ?? null;
    let uploadSessionId = existing?.uploadSessionId ?? null;
    try {
      await enqueueAnnualWrite(async () => {
      if (!storageKey || !uploadSessionId) {
        try {
          const begin = await apiJson<{
            signed_url: string;
            storage_key: string;
            upload_session_id: string;
            read_model_version?: number;
          }>(
            moduleClientOperationsAnnualCommands(clientId),
            {
              method: 'POST',
              body: JSON.stringify({
                type: 'begin_annual_document_direct_upload',
                payload: {
                  file_name: file.name,
                  file_size: file.size,
                  mime_type: file.type || null,
                  ...(target.kind === 'document' ? { row_id: target.id } : { submission_id: target.id }),
                },
                expected_version: expectedVersionRef.current,
                tab_scope: annualTab.tab_key,
              }),
            },
          );
          if (!begin?.signed_url || !begin.storage_key || !begin.upload_session_id) {
            throw new Error('Direct upload failed');
          }
          const next = nextExpectedAnnualVersionForScope({
            scopeKey: documentListScopeKey,
            previousScopeKey: documentListScopeKeyRef.current,
            currentExpected: expectedVersionRef.current,
            incomingVersion: begin.read_model_version,
          });
          documentListScopeKeyRef.current = next.scopeKey;
          expectedVersionRef.current = next.expected;
          storageKey = begin.storage_key;
          uploadSessionId = begin.upload_session_id;
          await putFileToSignedUploadUrl(begin.signed_url, file, (ratio) => {
            setRowFileOp(rowKey, { kind: 'upload', progress: ratio });
          });
        } catch (beginErr) {
          const status = Number((beginErr as { status?: number }).status ?? 0);
          const code = String((beginErr as { code?: string }).code ?? '');
          const message = String((beginErr as { message?: string }).message ?? '');
          const unknownCommand = status === 400 && /סוג פקודה לא מוכר/.test(message);
          if (unknownCommand || status === 404 || code === 'DIRECT_UPLOAD_UNAVAILABLE') {
            await fallbackBase64Upload(target, file);
            setRowFileOp(rowKey, null);
            return;
          }
          throw beginErr;
        }
      }
      setRowFileOp(rowKey, { kind: 'saving' });
      await completeDirectUpload(target, file, storageKey, uploadSessionId);
      setRowFileOp(rowKey, null);
      });
    } catch (e) {
      const message = userFacingApiMessage(e);
      const raw = String((e as { message?: string }).message ?? '');
      const code = String((e as { code?: string }).code ?? '');
      const objectMissing = /הקובץ לא הועלה/.test(raw);
      const sessionClosed = code === 'SESSION_EXPIRED' || code === 'SESSION_CLOSED' || /Upload session expired/.test(raw);
      setRowFileOp(rowKey, {
        kind: 'error',
        message,
        retry: file,
        storageKey: objectMissing || sessionClosed ? undefined : storageKey ?? undefined,
        uploadSessionId: objectMissing || sessionClosed ? undefined : uploadSessionId ?? undefined,
      });
      setErr(message);
    }
  };

  const onFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const target = uploadTarget;
    setUploadTarget(null);
    if (!file || !target) return;
    void attachUploadedFile(target, file);
  };

  const retryRowUpload = (rowId: string) => {
    const op = rowFileOps[rowId];
    if (op?.kind !== 'error') return;
    void attachUploadedFile({ kind: 'document', id: rowId }, op.retry, {
      storageKey: op.storageKey,
      uploadSessionId: op.uploadSessionId,
    });
  };

  const removeRowFile = async (rowId: string) => {
    if (isAnnualDocumentRowBusy({
      uploadPending: rowFileOps[rowId]?.kind === 'upload',
      removePending: rowFileOps[rowId]?.kind === 'remove',
    })) {
      return;
    }
    setRowFileOp(rowId, { kind: 'remove' });
    setErr('');
    try {
      const out = await postAnnualCommand('remove_annual_document_file', { row_id: rowId });
      applyReturnedCase(out);
      setRowFileOp(rowId, null);
    } catch (e) {
      setRowFileOp(rowId, null);
      setErr(userFacingApiMessage(e));
    }
  };

  const saveNotes = async () => {
    await postCmd('update_annual_notes', { notes: notesDraft });
  };

  const annualYearReady = !isAnnualBoard || yearView != null;
  const activeDocuments = yearView?.documents_table ?? (isAnnualBoard ? { ...annualTab.documents_table, rows: [] } : annualTab.documents_table);
  const showChecklist = annualYearReady && (yearView ? yearView.visibility.show_working_checklist : annualTab.visibility.show_documents);
  const showMissingProblem =
    annualYearReady &&
    (yearView
      ? yearView.visibility.show_missing_as_active_problem
      : annualTab.visibility.show_missing_as_active_problem !== false && isAnnualBoard
        ? true
        : annualTab.visibility.show_missing_as_active_problem === true);
  const showReadiness =
    annualYearReady &&
    (yearView
      ? yearView.visibility.show_document_readiness
      : isAnnualBoard
        ? true
        : annualTab.visibility.show_document_readiness === true);
  const showDeadline =
    annualYearReady &&
    (yearView ? yearView.visibility.show_deadline : isAnnualBoard ? true : annualTab.visibility.show_deadline === true);
  const showFiledConfirmation =
    yearView?.visibility.show_filed_confirmation === true ||
    (!isAnnualBoard && annualTab.visibility.show_filed_confirmation === true);
  const filedConfirmation = yearView?.filed_confirmation ?? annualTab.filed_confirmation ?? null;
  const filingStatus = yearView?.filing_status ?? (isAnnualBoard ? null : annualTab.filing_status);
  const documentReadiness = yearView?.document_readiness ?? (isAnnualBoard ? null : annualTab.document_readiness ?? annualTab.status);
  const completionPercent = yearView?.completion_percent ?? (annualYearReady ? annualTab.completion_percent : 0);
  const missingDocuments =
    yearView?.missing_documents ?? (isAnnualBoard ? [] : annualTab.missing_documents);
  const docHeaders = activeDocuments.column_headers_he;
  const subHeaders = annualTab.submissions_table.column_headers_he;

  return (
    <div className="nx-annual-root nx-ws-annual" data-tab-key={annualTab.tab_key}>
      <input ref={fileRef} type="file" style={{ display: 'none' }} onChange={onFileChange} />

      {err ? (
        <p className="nx-annual-err" role="alert">
          {err}
        </p>
      ) : null}

      {boardYears.length > 0 || olderYearSelect?.visible ? (
        <div className="nx-annual-year-tabs" role="tablist" aria-label={t('clientOperations.annual.yearTabsAria')} data-testid="annual-tab-year-tabs">
          {boardYears.map((year) => {
            const selected = year.tax_year === displayedYear;
            const view = yearViews.find((item) => item.tax_year === year.tax_year);
            const canSelect = view?.allowed_actions.can_select ?? year.can_select_working;
            return (
              <button
                key={year.tax_year}
                type="button"
                role="tab"
                aria-selected={selected}
                className={`nx-annual-year-tab${selected ? ' is-selected' : ''}${year.filed ? ' is-filed' : ' is-open'}`}
                data-testid={`annual-tab-filing-year-${year.tax_year}`}
                disabled={!canSelect}
                onClick={() => selectYearTab(year.tax_year, canSelect)}
              >
                {year.tax_year}
              </button>
            );
          })}
          {olderYearSelect?.visible ? (
            <label className="nx-annual-older-year">
              <span className="nx-annual-older-year-label">{t(olderYearSelect.label_key)}</span>
              <select
                className="nx-annual-older-year-select"
                dir={lang === 'he' ? 'rtl' : 'ltr'}
                data-testid="annual-tab-older-year-select"
                value={extraYears.includes(displayedYear as number) ? String(displayedYear) : ''}
                disabled={!olderYearSelect.can_select}
                onChange={(e) => {
                  const nextYear = Number(e.target.value);
                  const option = olderYears.find((row) => row.tax_year === nextYear);
                  if (!option) return;
                  selectYearTab(option.tax_year, option.can_select);
                }}
              >
                <option value="">{t(olderYearSelect.placeholder_key)}</option>
                {olderYears.map((year) => (
                  <option key={year.tax_year} value={year.tax_year}>
                    {year.tax_year}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      ) : null}

      <div className="nx-annual-year-panel" data-testid="annual-tab-year-panel">
        {yearContentPending ? (
          <p className="nx-annual-year-loading" role="status">
            {t('clientOperations.annual.yearContentLoading')}
          </p>
        ) : null}
      {!isAnnualBoard ? (
        <div className="nx-annual-dashboard nx-capital-top-panels" data-testid="capital-tab-top-panels">
          <article className="nx-annual-dash-card nx-capital-ready-panel" data-testid="capital-tab-ready-panel">
            <h3 className="nx-annual-dash-card-title">
              {t(annualTab.capital_workspace?.working_panel.title_key ?? 'clientOperations.annual.readyForNewCapital')}
            </h3>
            <ClientOperationsFilingDateField
              id={`capital-due-date-${clientId}`}
              label={t(annualTab.capital_workspace?.working_panel.date_field_label_key ?? 'clientOperations.annual.assignCapitalDueDate')}
              value={displayedPendingIsoDate({
                confirmed: annualTab.assigned_due_date ?? annualTab.capital_workspace?.working_panel.assigned_due_date,
                pending: pendingDueDate,
              })}
              lang={lang}
              dir={dir}
              disabled={!annualTab.permissions.can_edit || !(annualTab.capital_workspace?.working_panel.can_assign_due_date ?? annualTab.permissions.can_edit)}
              pending={pendingDueDate != null}
              calendarClassName="nx-capital-tab-calendar"
              onChange={(iso) => void assignCapitalDueDate(iso)}
            />
            {annualTab.visibility.show_working_status && annualTab.status.label_key ? (
              <div className="nx-annual-dash-status-row nx-capital-status-deadline-row" data-testid="annual-tab-capital-status">
                <p className="nx-annual-readiness">
                  <span
                    className={`nx-annual-dash-dot nx-annual-dash-dot--${annualTab.status.color}`}
                    aria-hidden
                  />
                  <span>{localizeSystemLabel(t, annualTab.status.label_key, annualTab.status.label_he)}</span>
                </p>
                {showDeadline ? (
                  <>
                    <span className="nx-annual-status-sep" aria-hidden>
                      |
                    </span>
                    <div className="nx-annual-dash-deadline">
                      <IconCalendarSmall />
                      <span>
                        {annualTab.deadline_info.is_overdue
                          ? t('clientOperations.annual.late')
                          : fillI18n(t('clientOperations.annual.daysLeftToFile'), {
                              n: annualTab.deadline_info.days_left,
                            })}
                      </span>
                    </div>
                  </>
                ) : null}
              </div>
            ) : showDeadline ? (
              <div className="nx-annual-dash-deadline">
                <IconCalendarSmall />
                <span>
                  {annualTab.deadline_info.is_overdue
                    ? t('clientOperations.annual.late')
                    : fillI18n(t('clientOperations.annual.daysLeftToFile'), { n: annualTab.deadline_info.days_left })}
                </span>
              </div>
            ) : null}
          </article>
          <article className="nx-annual-dash-card nx-capital-history-panel" data-testid="capital-tab-history-panel">
            <h3 className="nx-annual-dash-card-title">
              {t(annualTab.capital_workspace?.history_panel.title_key ?? 'clientOperations.annual.capitalHistory')}
            </h3>
            {(annualTab.capital_workspace?.history_panel.entries ?? []).length === 0 ? (
              <p className="nx-annual-dash">{t(annualTab.capital_workspace?.history_panel.empty_state_key ?? 'clientOperations.annual.capitalHistoryEmpty')}</p>
            ) : (
              <ul className="nx-capital-history-list">
                {(annualTab.capital_workspace?.history_panel.entries ?? []).map((entry) => {
                  const open = historyOpenKey === entry.folder_key;
                  return (
                    <li key={entry.folder_key} className={`nx-capital-history-item${open ? ' is-open' : ''}`}>
                      <div className="nx-capital-history-row">
                        <strong>{fillI18n(t(entry.folder_label_key), { n: entry.sequence_no })}</strong>
                        <span className="nx-annual-status-chip nx-annual-status-chip--neutral">
                          {t('clientOperations.annual.filedStatus')}
                        </span>
                        <span data-testid={`capital-history-submitted-${entry.sequence_no}`}>
                          {entry.submitted_on || '—'}
                        </span>
                        <button
                          type="button"
                          className="nx-annual-folder-btn"
                          data-testid={`annual-tab-capital-folder-${entry.sequence_no}`}
                          data-instance-id={entry.instance_id}
                          aria-expanded={open}
                          onClick={() => setHistoryOpenKey(open ? null : entry.folder_key)}
                          title={t('clientOperations.annual.expandFolder')}
                        >
                          <IconFolder />
                        </button>
                      </div>
                      {open ? (
                        <ul className="nx-annual-logical-folder-files">
                          {entry.files.length === 0 ? (
                            <li className="nx-annual-dash">{t('clientOperations.annual.folderEmpty')}</li>
                          ) : (
                            entry.files.map((file) => (
                              <li key={file.file_asset_id} className="nx-annual-logical-folder-file">
                                <span className="nx-annual-folder-file-name">
                                  {file.file_name || t(file.source_kind_label_key)}
                                </span>
                                {(file.actions?.can_preview ?? file.can_open) ? (
                                  <button
                                    type="button"
                                    className="nx-annual-folder-file-preview"
                                    disabled={busy || !(file.actions?.can_open ?? file.can_open)}
                                    onClick={() => void openFile(file.file_asset_id)}
                                  >
                                    {t('clientOperations.annual.previewFile')}
                                  </button>
                                ) : null}
                              </li>
                            ))
                          )}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </article>
        </div>
      ) : (
      <div className={`nx-annual-dashboard${showMissingProblem ? '' : ' is-single'}`}>
        <article className="nx-annual-dash-card nx-annual-dash-card--status" aria-labelledby="nx-annual-dash-status-heading">
          <h3 id="nx-annual-dash-status-heading" className="nx-annual-dash-card-title">
            {localizeSystemLabel(t, annualTab.status_card_title_key, annualTab.status_card_title_he)}
          </h3>
          {filingStatus && isAnnualBoard ? (
            <p
              className={`nx-annual-filing-status${filingStatus.filed ? ' is-filed' : ''}${yearView?.filing_tone ? ` is-${yearView.filing_tone}` : ''}`}
              data-testid="annual-tab-filing-status"
            >
              {t(filingStatus.label_key)}
              {filingStatus.submitted_on ? ` · ${filingStatus.submitted_on}` : ''}
            </p>
          ) : yearContentPending ? (
            <p className="nx-annual-year-loading" role="status" data-testid="annual-tab-filing-status-loading">
              {t('clientOperations.annual.yearContentLoading')}
            </p>
          ) : !isAnnualBoard && annualTab.status.label_he ? (
            <div className="nx-annual-dash-status-row" data-testid="annual-tab-capital-status">
              <span className={`nx-annual-status-chip nx-annual-status-chip--${annualTab.status.color}`}>
                {localizeSystemLabel(t, annualTab.status.label_key, annualTab.status.label_he)}
              </span>
            </div>
          ) : null}
          {showFiledConfirmation && filedConfirmation ? (
            <div className="nx-annual-filed-confirm" data-testid="annual-tab-filed-confirmation">
              <p>{t(filedConfirmation.label_key)}</p>
              {filedConfirmation.submitted_on ? (
                <p data-testid="annual-tab-actual-submitted-on">{filedConfirmation.submitted_on}</p>
              ) : null}
              {filedConfirmation.archive_folder_key ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                  data-testid="annual-tab-open-archive"
                  onClick={() => setArchiveOpenKey(filedConfirmation.archive_folder_key ?? null)}
                >
                  {t(filedConfirmation.open_archive_label_key)}
                </button>
              ) : null}
            </div>
          ) : null}
          {showReadiness && documentReadiness ? (
          <p
            className="nx-annual-readiness"
            data-testid="annual-tab-document-readiness"
          >
            <span
              className={`nx-annual-dash-dot nx-annual-dash-dot--${documentReadiness.color}`}
              aria-hidden
            />
            <span>
              {t('clientOperations.annual.documentReadiness')}:{' '}
              {localizeSystemLabel(
                t,
                documentReadiness.label_key,
                documentReadiness.label_he,
              )}
            </span>
          </p>
          ) : null}
          {showMissingProblem && annualTab.risk_indicator.label_he ? (
            <p className="nx-annual-dash-risk">{localizeSystemLabel(t, annualTab.risk_indicator.label_key, annualTab.risk_indicator.label_he)}</p>
          ) : null}
          {showDeadline ? (
          <div className="nx-annual-dash-deadline">
            <IconCalendarSmall />
            <span>
              {(yearView?.deadline_info ?? annualTab.deadline_info).is_overdue
                ? t('clientOperations.annual.late')
                : fillI18n(t('clientOperations.annual.daysLeftToFile'), { n: (yearView?.deadline_info ?? annualTab.deadline_info).days_left })}
            </span>
          </div>
          ) : null}
        </article>
        {showMissingProblem ? (
        <article className="nx-annual-dash-card nx-annual-dash-card--missing" aria-labelledby="nx-annual-dash-missing-heading">
          <h3 id="nx-annual-dash-missing-heading" className="nx-annual-dash-card-title">
            {localizeSystemLabel(
              t,
              annualTab.missing_documents_section_title_key,
              annualTab.missing_documents_section_title_he,
            )}
          </h3>
          <div className="nx-annual-missing-dropdown-wrap">
            <select
              className="nx-annual-missing-dropdown"
              dir={lang === 'he' ? 'rtl' : 'ltr'}
              defaultValue=""
              aria-label={localizeSystemLabel(
                t,
                annualTab.missing_documents_section_title_key,
                annualTab.missing_documents_section_title_he,
              )}
            >
              <option value="" disabled>
                {localizeSystemLabel(
                  t,
                  annualTab.missing_documents_section_title_key,
                  annualTab.missing_documents_section_title_he,
                )}
              </option>
              {missingDocuments.length === 0 ? (
                <option value="none">{t('clientOperations.annual.noMissingDocuments')}</option>
              ) : (
                missingDocuments.map((name, index) => {
                  const row = activeDocuments.rows.find((r) => r.document_name_he === name);
                  return (
                    <option key={`${name}:${index}`} value={name}>
                      {localizeSystemLabel(t, row?.document_name_key, name, lang)}
                    </option>
                  );
                })
              )}
            </select>
          </div>
          <div
            className="nx-annual-dash-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={completionPercent}
            aria-label={t('clientOperations.annual.completeDocuments')}
          >
            <div
              className={`nx-annual-dash-progress-fill nx-annual-dash-progress-fill--${documentReadiness?.color ?? 'yellow'}`}
              style={{ width: `${completionPercent}%` }}
            />
          </div>
        </article>
        ) : null}
      </div>
      )}

      {showChecklist ? (
        <section>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <h3 className="nx-annual-card-title nx-annual-documents-year-heading" data-testid="annual-tab-documents-year-heading">
              {isAnnualBoard && displayedYear != null
                ? fillI18n(
                    t(
                      yearView?.documents_year_heading?.label_key ??
                        annualTab.documents_year_heading_label_key ??
                        'clientOperations.annual.documentsForTaxYear',
                    ),
                    { year: displayedYear },
                  )
                : localizeSystemLabel(t, activeDocuments.card_title_key, activeDocuments.card_title_he)}
            </h3>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              {activeDocuments.add_custom_enabled ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                  disabled={busy}
                  onClick={() => setNamePrompt({ kind: 'add' })}
                >
                  {localizeSystemLabel(
                    t,
                    activeDocuments.add_custom_label_key,
                    activeDocuments.add_custom_label_he,
                  )}
                </button>
              ) : null}
              {annualTab.client_document_list ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                  disabled={busy}
                  data-testid="annual-client-document-list-open"
                  onClick={() => setPdfListOpen(true)}
                >
                  {t(annualTab.client_document_list.generate_label_key)}
                </button>
              ) : null}
            </div>
          </div>
          {activeDocuments.summary ? (
            <div className="nx-annual-summary-bar" role="status">
              <span className="nx-annual-summary-item">
                <span className="nx-annual-summary-label">
                  {localizeSystemLabel(
                    t,
                    activeDocuments.summary.total_label_key,
                    activeDocuments.summary.total_label_he,
                    lang,
                  )}
                </span>
                <span className="nx-annual-summary-value">{activeDocuments.summary.total_count}</span>
              </span>
              <span className="nx-annual-summary-sep" aria-hidden />
              <span className="nx-annual-summary-item">
                <span className="nx-annual-summary-label">
                  {localizeSystemLabel(
                    t,
                    activeDocuments.summary.received_label_key,
                    activeDocuments.summary.received_label_he,
                    lang,
                  )}
                </span>
                <span className="nx-annual-summary-value">{activeDocuments.summary.received_count}</span>
              </span>
              <span className="nx-annual-summary-sep" aria-hidden />
              {typeof activeDocuments.summary.unreceived_count === 'number' ? (
                <>
                  <span className="nx-annual-summary-item">
                    <span className="nx-annual-summary-label">
                      {localizeSystemLabel(
                        t,
                        activeDocuments.summary.unreceived_label_key,
                        activeDocuments.summary.unreceived_label_he ?? t('clientOperations.annual.unreceivedCount'),
                        lang,
                      )}
                    </span>
                    <span className="nx-annual-summary-value">{activeDocuments.summary.unreceived_count}</span>
                  </span>
                  <span className="nx-annual-summary-sep" aria-hidden />
                </>
              ) : null}
              <span className="nx-annual-summary-item">
                <span className="nx-annual-summary-label">
                  {localizeSystemLabel(
                    t,
                    activeDocuments.summary.missing_label_key,
                    activeDocuments.summary.missing_label_he,
                    lang,
                  )}
                </span>
                <span className="nx-annual-summary-value">{activeDocuments.summary.missing_count}</span>
              </span>
              <span className="nx-annual-summary-sep" aria-hidden />
              <span className="nx-annual-summary-item">
                <span className="nx-annual-summary-label">
                  {localizeSystemLabel(
                    t,
                    activeDocuments.summary.updated_label_key,
                    t('clientOperations.fees.lastUpdated'),
                    lang,
                  )}
                </span>
                <span className="nx-annual-summary-value nx-annual-summary-value--muted">{activeDocuments.summary.updated_display_he}</span>
              </span>
            </div>
          ) : null}
          <div className="nx-annual-table-wrap">
            <table className="nx-annual-table nx-annual-table--documents">
              <colgroup>
                <col className="nx-annual-col--received" />
                <col className="nx-annual-col--doc-name" />
                <col className="nx-annual-col--file" />
                <col className="nx-annual-col--status" />
                <col className="nx-annual-col--note" />
              </colgroup>
              <thead>
                <tr>
                  {docHeaders.map((h, idx) => (
                    <th key={h}>
                      {idx === 0
                        ? ''
                        : localizeSystemLabel(t, activeDocuments.column_header_keys?.[idx], h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {activeDocuments.rows.length === 0 ? (
                  <tr>
                    <td colSpan={docHeaders.length} className="nx-annual-empty-cell">
                      {localizeSystemLabel(
                        t,
                        activeDocuments.empty_state_key,
                        activeDocuments.empty_state_he,
                      )}
                    </td>
                  </tr>
                ) : (
                  activeDocuments.rows.map((row) => {
                    const markKey = checkboxOptimisticMarkKey(
                      clientId,
                      `annual-doc:${row.row_id}`,
                      receivedPeriodKey,
                      { userId, organizationId },
                    );
                    const overlayChecked = resolveOptimisticCheckboxChecked({
                      aggregateChecked: row.received,
                      entry: annualReceivedPendingEntries().get(markKey),
                      viewedPeriodKey: receivedPeriodKey,
                    });
                    const togglePending = pendingReceivedKeysRef.current.has(markKey);
                    return (
                    <DocumentRow
                      key={row.row_id}
                      row={row}
                      overlayChecked={overlayChecked}
                      capital={!isAnnualBoard}
                      busy={isAnnualDocumentRowBusy({
                        uploadPending:
                          rowFileOps[row.row_id]?.kind === 'upload' ||
                          rowFileOps[row.row_id]?.kind === 'saving',
                        removePending: rowFileOps[row.row_id]?.kind === 'remove',
                      })}
                      fileOp={rowFileOps[row.row_id] ?? null}
                      togglePending={togglePending}
                      onToggle={() =>
                        void toggleReceived(row.row_id, overlayChecked, !overlayChecked)
                      }
                      onPickFile={() => pickFileForRow(row.row_id)}
                      onOpenFile={() => row.file.file_asset_id && void openFile(row.file.file_asset_id)}
                      onRemoveFile={() => void removeRowFile(row.row_id)}
                      onRetryUpload={() => retryRowUpload(row.row_id)}
                      onRowNoteBlur={(note) => {
                        const next = note.trim() === '' ? null : note;
                        if (next === row.row_note) return;
                        void postCmd('update_annual_document_row', { row_id: row.row_id, row_note: next });
                      }}
                      onRemoveRow={() => setConfirmDlg({ kind: 'delete-row', rowId: row.row_id })}
                      onRename={() =>
                        setNamePrompt({ kind: 'rename', rowId: row.row_id, name: row.document_name_he })
                      }
                    />
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      ) : annualTab.client_document_list ? (
        <div className="nx-annual-pdf-open-row">
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
            disabled={busy}
            data-testid="annual-client-document-list-open"
            onClick={() => setPdfListOpen(true)}
          >
            {t(annualTab.client_document_list.generate_label_key)}
          </button>
        </div>
      ) : null}
      </div>

      <div
        className={`nx-annual-lower${
          annualTab.visibility.show_submissions && annualTab.visibility.show_notes ? '' : ' is-single'
        }`}
      >
        {annualTab.visibility.show_submissions ? (
          <section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <h3 className="nx-annual-card-title">{localizeSystemLabel(t, annualTab.submissions_table.card_title_key, annualTab.submissions_table.card_title_he)}</h3>
              {annualTab.submissions_table.add_row_enabled ? (
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
                  disabled={busy}
                  onClick={() => setSubmissionDlg({ mode: 'add' })}
                >
                  {localizeSystemLabel(
                    t,
                    annualTab.submissions_table.add_row_label_key,
                    annualTab.submissions_table.add_row_label_he,
                  )}
                </button>
              ) : null}
            </div>
            <div className="nx-annual-table-wrap">
              <table className="nx-annual-table nx-annual-table--submissions">
                <colgroup>
                  <col className="nx-annual-sub-col--year" />
                  <col className="nx-annual-sub-col--date" />
                  <col className="nx-annual-sub-col--status" />
                  <col className="nx-annual-sub-col--report" />
                  <col className="nx-annual-sub-col--actions" />
                </colgroup>
                <thead>
                  <tr>
                    {subHeaders.map((h, idx) => (
                      <th key={h}>{localizeSystemLabel(t, annualTab.submissions_table.column_header_keys?.[idx], h)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {annualTab.submissions_table.rows.length === 0 ? (
                    <tr>
                      <td colSpan={subHeaders.length} className="nx-annual-empty-cell">
                        {localizeSystemLabel(
                          t,
                          annualTab.submissions_table.empty_state_key,
                          annualTab.submissions_table.empty_state_he,
                        )}
                      </td>
                    </tr>
                  ) : (
                    annualTab.submissions_table.rows.map((s) => (
                      <tr key={s.submission_id}>
                        <td>{s.tax_year}</td>
                        <td>{s.submitted_on}</td>
                        <td>{localizeSystemLabel(t, s.status_label_key, s.status_label_he)}</td>
                        <td>
                          {s.file.state === 'attached' && s.file.file_asset_id ? (
                            <button
                              type="button"
                              className="nx-annual-report-file-action nx-annual-report-file-action--attached"
                              disabled={busy || !s.actions.can_open_file}
                              onClick={() => {
                                const id = s.file.file_asset_id;
                                if (id) void openFile(id);
                              }}
                              aria-label={t('clientOperations.annual.viewReport')}
                              title={t('clientOperations.annual.viewReport')}
                            >
                              <IconDocument />
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="nx-annual-report-file-action nx-annual-report-file-action--empty"
                              disabled={busy || !s.actions.can_attach_file}
                              onClick={() => pickFileForSubmission(s.submission_id)}
                              aria-label={t('clientOperations.annual.attachReport')}
                              title={t('clientOperations.annual.attachReport')}
                            >
                              <IconDocument />
                            </button>
                          )}
                        </td>
                        <td>
                          <div className="nx-annual-row-actions">
                            {s.actions.can_edit ? (
                              <button
                                type="button"
                                className="nx-annual-icon-action"
                                disabled={busy}
                                onClick={() => setSubmissionDlg({ mode: 'edit', row: s })}
                                aria-label={t('clientOperations.edit')}
                                title={t('clientOperations.edit')}
                              >
                                <IconEdit />
                              </button>
                            ) : null}
                            {s.actions.can_remove ? (
                              <button
                                type="button"
                                className="nx-annual-icon-action"
                                disabled={busy}
                                onClick={() =>
                                  setConfirmDlg({ kind: 'delete-submission', submissionId: s.submission_id })
                                }
                                aria-label={t('clientOperations.delete')}
                                title={t('clientOperations.delete')}
                              >
                                <IconTrash />
                              </button>
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            <ClientReceivedDocumentsFolder
              annualTab={annualTab}
              busy={busy}
              onCommand={(type, payload) => void postCmd(type, payload)}
              onOpenFile={(fileAssetId, download, filename) => void openFile(fileAssetId, download, filename)}
            />
          </section>
        ) : (
          <section>
            <ClientReceivedDocumentsFolder
              annualTab={annualTab}
              busy={busy}
              onCommand={(type, payload) => void postCmd(type, payload)}
              onOpenFile={(fileAssetId, download, filename) => void openFile(fileAssetId, download, filename)}
            />
          </section>
        )}

        {annualTab.visibility.show_notes ? (
          <section className="nx-annual-notes-card">
            <h3 className="nx-annual-card-title">{localizeSystemLabel(t, annualTab.notes_card.card_title_key, annualTab.notes_card.card_title_he)}</h3>
            <textarea
              className="nx-annual-notes-ta"
              value={notesDraft}
              onChange={(e) => setNotesDraft(e.target.value)}
              placeholder={localizeSystemLabel(
                t,
                annualTab.notes_card.placeholder_key,
                annualTab.notes_card.placeholder_he,
              )}
              disabled={!annualTab.notes_card.edit_enabled || busy}
            />
            {annualTab.notes_card.edit_enabled ? (
              <div className="nx-annual-dialog-footer" style={{ marginTop: 10 }}>
                <button type="button" className="nx-btn nx-btn-primary nx-btn-taxes-compact" disabled={busy} onClick={() => void saveNotes()}>
                  {localizeSystemLabel(t, annualTab.notes_card.save_label_key, annualTab.notes_card.save_label_he)}
                </button>
              </div>
            ) : null}
          </section>
        ) : null}
      </div>

      <AnnualArchiveFolders
        annualTab={annualTab}
        busy={busy}
        forcedOpenKey={archiveOpenKey}
        onOpenFile={(fileAssetId) => void openFile(fileAssetId)}
      />

      {pdfListOpen && annualTab.client_document_list ? (
        <ClientAnnualClientDocumentListModal
          list={{
            ...annualTab.client_document_list,
            download_label_key:
              annualTab.client_document_list.download_label_key ??
              'clientOperations.annual.clientDocumentListDownload',
            email_label_key:
              annualTab.client_document_list.email_label_key ?? 'clientOperations.annual.clientDocumentListEmail',
            can_send_email: Boolean(annualTab.client_document_list.can_send_email),
            recipient_email: annualTab.client_document_list.recipient_email ?? null,
          }}
          dir={dir}
          t={t}
          busy={pdfListBusy}
          busyKind={pdfListBusyKind}
          busyLabel={pdfListBusyLabel}
          statusMessage={pdfListStatus}
          threadId={clientListThreadId}
          onThreadIdChange={setClientListThreadId}
          onClose={() => setPdfListOpen(false)}
          onGenerate={(selectedRowIds) => {
            void runPdfListCommand('generate_client_document_list_pdf', {
              declaration_date: annualTab.assigned_due_date ?? null,
              selected_row_ids: selectedRowIds,
            });
          }}
          onPreview={(fileAssetId) => void openFile(fileAssetId)}
          onDownload={(fileAssetId) => void openFile(fileAssetId, true)}
          onSendDocflow={(threadId, sendId) => {
            void runPdfListCommand('send_client_document_list_via_docflow', {
              thread_id: threadId,
              send_id: sendId,
            });
          }}
          onSendEmail={(sendId) => {
            void runPdfListCommand('send_client_document_list_via_email', { send_id: sendId });
          }}
        />
      ) : null}

      {namePrompt ? (
        <ClientOperationsPromptDialog
          title={
            namePrompt.kind === 'add'
              ? t('clientOperations.annual.addDocumentNamed')
              : t('clientOperations.annual.renameDocumentNamed')
          }
          initialValue={namePrompt.kind === 'rename' ? namePrompt.name : ''}
          placeholder={t('clientOperations.annual.documentName')}
          confirmLabel={
            namePrompt.kind === 'add'
              ? t('clientOperations.annual.addConfirm')
              : t('clientOperations.save')
          }
          cancelLabel={t('clientOperations.cancel')}
          emptyError={t('clientOperations.annual.documentNameRequired')}
          busy={busy}
          onClose={() => setNamePrompt(null)}
          onSubmit={(name) => {
            if (namePrompt.kind === 'add') {
              setNamePrompt(null);
              void postCmd('add_annual_document_row', {
                document_name_he: name,
                ...(displayedYear != null ? { tax_year: displayedYear } : {}),
              });
              return;
            }
            const rowId = namePrompt.rowId;
            const previous = namePrompt.name;
            setNamePrompt(null);
            if (name !== previous) {
              void postCmd('update_annual_document_row', { row_id: rowId, document_name_he: name });
            }
          }}
        />
      ) : null}

      {confirmDlg ? (
        <ClientOperationsConfirmDialog
          title={
            confirmDlg.kind === 'delete-row'
              ? t('clientOperations.annual.deleteRowConfirm')
              : t('clientOperations.annual.deleteRecordConfirm')
          }
          confirmLabel={t('clientOperations.confirmAction')}
          cancelLabel={t('clientOperations.cancel')}
          busy={busy}
          danger
          onClose={() => setConfirmDlg(null)}
          onConfirm={() => {
            const next = confirmDlg;
            setConfirmDlg(null);
            if (next.kind === 'delete-row') {
              void postCmd('remove_annual_document_row', { row_id: next.rowId });
            } else {
              void postCmd('remove_annual_submission_date', { submission_id: next.submissionId });
            }
          }}
        />
      ) : null}

      {submissionDlg ? (
        <SubmissionDialog
          state={submissionDlg}
          busy={busy}
          defaultTaxYear={annualTab.current_tax_year ?? annualTab.working_tax_year}
          onClose={() => setSubmissionDlg(null)}
          onSave={async (payload) => {
            if (submissionDlg.mode === 'add') {
              await postCmd('add_annual_submission_date', payload);
            } else {
              await postCmd('update_annual_submission_date', { submission_id: submissionDlg.row.submission_id, ...payload });
            }
            setSubmissionDlg(null);
          }}
        />
      ) : null}
    </div>
  );
}

function DocumentRow({
  row,
  overlayChecked,
  capital,
  busy,
  fileOp,
  togglePending,
  onToggle,
  onPickFile,
  onOpenFile,
  onRemoveFile,
  onRetryUpload,
  onRowNoteBlur,
  onRemoveRow,
  onRename,
}: {
  row: AnnualDocumentRowDto;
  overlayChecked: boolean;
  capital: boolean;
  busy: boolean;
  fileOp?: RowFileOp | null;
  togglePending?: boolean;
  onToggle: () => void;
  onPickFile: () => void;
  onOpenFile: () => void;
  onRemoveFile: () => void;
  onRetryUpload: () => void;
  onRowNoteBlur: (note: string) => void;
  onRemoveRow: () => void;
  onRename: () => void;
}) {
  const { t, lang } = useI18n();
  const [noteLocal, setNoteLocal] = useState(row.row_note ?? '');
  useEffect(() => {
    setNoteLocal(row.row_note ?? '');
  }, [row.row_id, row.row_note]);

  const rowClass =
    row.row_style === 'success'
      ? `nx-annual-doc-row nx-annual-doc-row--success nx-annual-doc-row--completed`
      : `nx-annual-doc-row nx-annual-doc-row--${row.row_style}`;
  const uploading = fileOp?.kind === 'upload';
  const savingFile = fileOp?.kind === 'saving';
  const uploadError = fileOp?.kind === 'error';
  const progressPct = fileOp?.kind === 'upload' ? Math.max(2, Math.round(fileOp.progress * 100)) : 0;

  return (
    <tr className={rowClass}>
      <td className="nx-annual-td">
        <span className="nx-annual-received-cell">
          {capital && row.receipt_mark === 'cyan_check' ? (
            <span className="nx-annual-received-check" aria-hidden>
              ✓
            </span>
          ) : null}
          <input
            type="checkbox"
            checked={overlayChecked}
            disabled={!row.actions.can_toggle_received || togglePending}
            aria-busy={togglePending ? true : undefined}
            onChange={onToggle}
          />
          {togglePending ? (
            <span className="nx-annual-received-saving" aria-hidden />
          ) : null}
        </span>
      </td>
      <td className="nx-annual-td nx-annual-td--doc-name">
        <div className="nx-annual-doc-name-row">
          <span className="nx-annual-doc-name">{annualDocLabel(t, row, lang)}</span>
          {row.receipt_hint_key ? (
            <span className="nx-capital-receipt-hint">{t(row.receipt_hint_key)}</span>
          ) : null}
          {row.description_he ? (
            <button
              type="button"
              className="nx-annual-doc-info"
              aria-describedby={`annual-doc-tip-${row.row_id}`}
              aria-label={localizeSystemLabel(t, row.description_key, row.description_he)}
            >
              <span aria-hidden>i</span>
              <span id={`annual-doc-tip-${row.row_id}`} role="tooltip" className="nx-annual-doc-tooltip">
                {localizeSystemLabel(t, row.description_key, row.description_he)}
              </span>
            </button>
          ) : null}
          {row.source_type === 'custom' ? <span className="nx-annual-badge">{t('clientOperations.annual.customBadge')}</span> : null}
          {row.actions.can_rename_document || row.actions.can_remove_row ? (
            <span className="nx-annual-doc-inline-actions">
              {row.actions.can_rename_document ? (
                <button type="button" className="nx-annual-inline-action" disabled={busy} onClick={onRename}>
                  {t('clientOperations.annual.rename')}
                </button>
              ) : null}
              {row.actions.can_remove_row ? (
                <button type="button" className="nx-annual-inline-action nx-annual-inline-action--danger" disabled={busy} onClick={onRemoveRow}>
                  {t('clientOperations.delete')}
                </button>
              ) : null}
            </span>
          ) : null}
        </div>
      </td>
      <td className="nx-annual-td nx-annual-td--file">
        {row.file.state === 'attached' && row.file.file_asset_id && !uploading && !savingFile ? (
          <div className="nx-annual-file-cell">
            <span className="nx-annual-file-cell-icon" aria-hidden>
              <IconDocument />
            </span>
            <button type="button" className="nx-annual-file-name" onClick={onOpenFile} disabled={busy}>
              {row.file.file_name || t('clientOperations.annual.file')}
            </button>
            {row.actions.can_remove_file ? (
              <button
                type="button"
                className="nx-annual-file-remove"
                disabled={busy}
                onClick={onRemoveFile}
                title={t('clientOperations.annual.removeFile')}
              >
                {t('clientOperations.annual.removeFile')}
              </button>
            ) : null}
          </div>
        ) : uploading ? (
          <div className="nx-annual-file-cell nx-annual-file-cell--progress" aria-busy="true">
            <span className="nx-annual-file-upload-status">
              {t('clientOperations.annual.uploading')} {progressPct}%
            </span>
            <span className="nx-annual-file-progress" aria-hidden>
              <span className="nx-annual-file-progress-bar" style={{ width: `${progressPct}%` }} />
            </span>
          </div>
        ) : savingFile ? (
          <div className="nx-annual-file-cell nx-annual-file-cell--progress" aria-busy="true">
            <span className="nx-annual-file-upload-status">{t('clientOperations.saving')}</span>
            <span className="nx-annual-received-saving" aria-hidden />
          </div>
        ) : uploadError ? (
          <div className="nx-annual-file-cell nx-annual-file-cell--error">
            <span className="nx-annual-file-upload-status" title={fileOp?.kind === 'error' ? fileOp.message : undefined}>
              {t('clientOperations.annual.uploadFailed')}
            </span>
            <button type="button" className="nx-annual-file-remove" onClick={onRetryUpload}>
              {t('clientOperations.annual.retryUpload')}
            </button>
          </div>
        ) : row.actions.can_attach_file ? (
          <button
            type="button"
            className="nx-annual-folder-btn"
            title={t('clientOperations.annual.attachFile')}
            disabled={busy}
            onClick={onPickFile}
          >
            <IconFolder />
          </button>
        ) : (
          <span className="nx-annual-dash">—</span>
        )}
      </td>
      <td className="nx-annual-td">
        {row.badge_class ? (
          <span className={row.badge_class}>
            {localizeSystemLabel(t, row.status_label_key, row.status_label_he)}
          </span>
        ) : (
          <span className="nx-annual-dash">—</span>
        )}
      </td>
      <td className="nx-annual-td">
        <input
          className="nx-annual-note-inp"
          value={noteLocal}
          disabled={!row.actions.can_edit_row_note || busy}
          onChange={(e) => setNoteLocal(e.target.value)}
          onBlur={() => onRowNoteBlur(noteLocal)}
        />
      </td>
    </tr>
  );
}

function ClientReceivedDocumentsFolder({
  annualTab,
  busy,
  onCommand,
  onOpenFile,
}: {
  annualTab: AnnualTabModel;
  busy: boolean;
  onCommand: (type: string, payload: Record<string, unknown>) => void;
  onOpenFile: (fileAssetId: string, download?: boolean, filename?: string) => void;
}) {
  const { t } = useI18n();
  const received = annualTab.client_received_documents;
  const [open, setOpen] = useState(false);
  if (!received) return null;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) {
      if (!received.ack_on_open) return;
      onCommand('ack_client_received_documents', {
        folder_id: received.folder_id,
        viewed_through_at: received.viewed_through_at,
        viewed_through_id: received.viewed_through_id,
      });
    }
  };

  return (
    <section className="nx-annual-logical-folders nx-annual-received-card" data-testid="client-received-documents">
      <div className="nx-annual-received-head">
        <h3 className="nx-annual-card-title">{t('clientOperations.annual.receivedFromClient')}</h3>
        <div className="nx-annual-received-toolbar">
          <p className="nx-annual-received-status">
            {received.intake_open ? t('clientOperations.annual.intakeOpen') : t('clientOperations.annual.intakeClosed')}
          </p>
          {received.can_manage_intake ? (
            <button
              type="button"
              className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
              disabled={busy}
              onClick={() => onCommand(received.intake_command, {})}
            >
              {received.intake_open
                ? t('clientOperations.annual.closeIntake')
                : received.intake_reopen
                  ? t('clientOperations.annual.reopenIntake')
                  : t('clientOperations.annual.openIntake')}
            </button>
          ) : null}
        </div>
      </div>
      {received.scan_kind === 'antivirus_not_performed' ? (
        <p className="nx-annual-received-av" role="status">
          {received.scan_disclaimer?.he || t('collect.antivirusNotPerformed')}
        </p>
      ) : null}
      {received.folder_visible ? (
        <ul className="nx-annual-logical-folder-list">
          <li className={`nx-annual-logical-folder${open ? ' is-open' : ''}`}>
            <button
              type="button"
              className="nx-annual-logical-folder-head"
              aria-expanded={open}
              onClick={toggle}
              data-testid="client-received-folder"
            >
              <span className="nx-annual-received-folder-wrap">
                <IconFolder />
                {received.unread_visible ? (
                  <span className="nx-received-unread" aria-label={t('clientOperations.annual.newReceived')}>
                    {received.unread_count}
                  </span>
                ) : null}
              </span>
              <strong>{received.folder_name}</strong>
            </button>
            {open ? (
              <ul className="nx-annual-logical-folder-files">
                {received.show_empty_files ? (
                  <li className="nx-annual-dash">{t('clientOperations.annual.folderEmpty')}</li>
                ) : (
                  received.files.map((file) => (
                    <li key={file.id} className="nx-annual-logical-folder-file">
                      <span className="nx-annual-folder-file-name">{file.file_name}</span>
                      <span className="nx-annual-folder-file-date">{file.received_at.slice(0, 10)}</span>
                      {file.can_open ? (
                        <>
                          <button
                            type="button"
                            className="nx-annual-folder-file-preview"
                            disabled={busy}
                            onClick={() => onOpenFile(file.file_asset_id, false, file.file_name)}
                          >
                            {t('clientOperations.annual.previewFile')}
                          </button>
                          <button
                            type="button"
                            className="nx-annual-folder-file-preview"
                            disabled={busy}
                            onClick={() => onOpenFile(file.file_asset_id, true, file.file_name)}
                          >
                            {t('clientOperations.annual.clientDocumentListDownload')}
                          </button>
                        </>
                      ) : null}
                      {file.show_assign ? (
                        <select
                          disabled={busy}
                          defaultValue=""
                          onChange={(e) => {
                            const rowId = e.target.value;
                            if (!rowId) return;
                            onCommand('assign_client_received_document', {
                              received_file_id: file.id,
                              row_id: rowId,
                            });
                          }}
                        >
                          <option value="">{t('clientOperations.annual.assignToRow')}</option>
                          {received.assign_targets.map((target) => (
                            <option key={target.row_id} value={target.row_id}>
                              {target.label}
                            </option>
                          ))}
                        </select>
                      ) : null}
                    </li>
                  ))
                )}
              </ul>
            ) : null}
          </li>
        </ul>
      ) : null}
    </section>
  );
}

function AnnualArchiveFolders({
  annualTab,
  busy,
  forcedOpenKey,
  onOpenFile,
}: {
  annualTab: AnnualTabModel;
  busy: boolean;
  forcedOpenKey?: string | null;
  onOpenFile: (fileAssetId: string) => void;
}) {
  const { t } = useI18n();
  const [openKeys, setOpenKeys] = useState<Record<string, boolean>>({});
  useEffect(() => {
    if (!forcedOpenKey) return;
    setOpenKeys((prev) => ({ ...prev, [forcedOpenKey]: true }));
  }, [forcedOpenKey]);
  const yearFolders = annualTab.year_folders ?? [];
  const showLegacyCapitalFolders = annualTab.visibility.show_legacy_capital_folders === true;
  const capitalFolders = showLegacyCapitalFolders ? annualTab.capital_folders ?? [] : [];
  useEffect(() => {
    if (capitalFolders.length === 0) return;
    setOpenKeys((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const folder of capitalFolders) {
        if (next[folder.folder_key] === undefined) {
          next[folder.folder_key] = true;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [capitalFolders]);
  if (yearFolders.length === 0 && capitalFolders.length === 0) return null;

  const toggle = (key: string) => {
    setOpenKeys((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section className="nx-annual-logical-folders nx-annual-logical-folders--archive" data-testid="annual-tab-logical-folders">
      {yearFolders.length > 0 ? (
        <div>
          <h3 className="nx-annual-card-title">{t('clientOperations.annual.yearFolders')}</h3>
          <ul className="nx-annual-logical-folder-list">
            {yearFolders.map((folder) => {
              const open = Boolean(openKeys[folder.folder_key]);
              return (
                <li key={folder.folder_key} className={`nx-annual-logical-folder${open ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="nx-annual-logical-folder-head"
                    aria-expanded={open}
                    onClick={() => toggle(folder.folder_key)}
                    data-testid={`annual-tab-year-folder-${folder.tax_year}`}
                  >
                    <IconFolder />
                    <strong>{folder.label}</strong>
                    <span>{t('clientOperations.annual.filedStatus')}</span>
                  </button>
                  {open ? (
                    <ul className="nx-annual-logical-folder-files">
                      {folder.files.length === 0 ? (
                        <li className="nx-annual-dash">{t('clientOperations.annual.folderEmpty')}</li>
                      ) : (
                        folder.files.map((file) => (
                          <li key={file.file_asset_id} className="nx-annual-logical-folder-file">
                            <span className="nx-annual-folder-file-name">
                              {file.file_name || t(file.source_kind_label_key)}
                            </span>
                            <span className="nx-annual-folder-file-type">
                              {file.type_label || t(file.source_kind_label_key)}
                            </span>
                            <span className="nx-annual-folder-file-date">{file.uploaded_on || folder.submitted_on}</span>
                            {(file.actions?.can_preview ?? file.can_open) ? (
                              <button
                                type="button"
                                className="nx-annual-folder-file-preview"
                                disabled={busy || !(file.actions?.can_open ?? file.can_open)}
                                onClick={() => onOpenFile(file.file_asset_id)}
                              >
                                {t('clientOperations.annual.previewFile')}
                              </button>
                            ) : null}
                          </li>
                        ))
                      )}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
      {capitalFolders.length > 0 ? (
        <div>
          <h3 className="nx-annual-card-title">{t('clientOperations.annual.capitalFolders')}</h3>
          <ul className="nx-annual-logical-folder-list">
            {capitalFolders.map((folder) => {
              const open = Boolean(openKeys[folder.folder_key]);
              return (
                <li key={folder.folder_key} className={`nx-annual-logical-folder${open ? ' is-open' : ''}`}>
                  <button
                    type="button"
                    className="nx-annual-logical-folder-head"
                    aria-expanded={open}
                    data-instance-id={folder.instance_id}
                    data-testid={`annual-tab-capital-folder-${folder.sequence_no}`}
                    onClick={() => toggle(folder.folder_key)}
                  >
                    <IconFolder />
                    <strong>{fillI18n(t(folder.folder_label_key), { n: folder.sequence_no })}</strong>
                    <span>
                      {folder.filed ? t('clientOperations.annual.filedStatus') : t('clientOperations.annual.notFiledStatus')}
                    </span>
                  </button>
                  {open ? (
                    <ul className="nx-annual-logical-folder-files">
                      {folder.files.length === 0 ? (
                        <li className="nx-annual-dash">{t('clientOperations.annual.folderEmpty')}</li>
                      ) : (
                        folder.files.map((file) => (
                          <li key={file.file_asset_id} className="nx-annual-logical-folder-file">
                            <span className="nx-annual-folder-file-name">
                              {file.file_name || t(file.source_kind_label_key)}
                            </span>
                            <span className="nx-annual-folder-file-type">
                              {file.type_label || t(file.source_kind_label_key)}
                            </span>
                            <span className="nx-annual-folder-file-date">{file.uploaded_on || folder.submitted_on || '—'}</span>
                            {(file.actions?.can_preview ?? file.can_open) ? (
                              <button
                                type="button"
                                className="nx-annual-folder-file-preview"
                                disabled={busy || !(file.actions?.can_open ?? file.can_open)}
                                onClick={() => onOpenFile(file.file_asset_id)}
                              >
                                {t('clientOperations.annual.previewFile')}
                              </button>
                            ) : null}
                          </li>
                        ))
                      )}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

function SubmissionDialog({
  state,
  busy,
  defaultTaxYear,
  onClose,
  onSave,
}: {
  state: NonNullable<SubmissionDialogState>;
  busy: boolean;
  defaultTaxYear?: number;
  onClose: () => void;
  onSave: (payload: Record<string, unknown>) => Promise<void>;
}) {
  const { t, lang } = useI18n();
  const isEdit = state.mode === 'edit';
  const r = isEdit ? state.row : null;
  const [taxYear, setTaxYear] = useState(isEdit ? String(r!.tax_year) : String(defaultTaxYear ?? ''));
  const [submittedOn, setSubmittedOn] = useState(isEdit ? r!.submitted_on : '');
  const [status, setStatus] = useState(isEdit ? r!.status : 'submitted');
  const [note, setNote] = useState(isEdit ? r!.note ?? '' : '');

  return (
    <div className="nx-annual-dialog-backdrop" role="presentation" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="nx-annual-dialog" role="dialog" aria-modal onMouseDown={(e) => e.stopPropagation()}>
        <WorkspaceNestedDialogClose disabled={busy} onClick={onClose} />
        <h4>{isEdit ? t('clientOperations.annual.editSubmission') : t('clientOperations.annual.addSubmissionDate')}</h4>
        <label>{t('clientOperations.annual.taxYear')}</label>
        <input type="number" value={taxYear} onChange={(e) => setTaxYear(e.target.value)} disabled={busy} />
        <label>{t('clientOperations.annual.submissionDate')}</label>
        <input type="date" min="2023-01-01" value={submittedOn} onChange={(e) => setSubmittedOn(e.target.value)} disabled={busy} />
        <label>{t('clientOperations.annual.status')}</label>
        <select dir={lang === 'he' ? 'rtl' : 'ltr'} value={status} onChange={(e) => setStatus(e.target.value)} disabled={busy}>
          <option value="submitted">{t('clientOperations.annual.submitted')}</option>
          <option value="late">{t('clientOperations.annual.late')}</option>
          <option value="extension">{t('clientOperations.annual.extended')}</option>
          <option value="draft">{t('clientOperations.annual.draft')}</option>
        </select>
        <label>{t('clientOperations.annual.note')}</label>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        <div className="nx-annual-dialog-footer">
          <button type="button" className="nx-btn nx-btn-secondary nx-btn-taxes-compact" disabled={busy} onClick={onClose}>
            {t('clientOperations.cancel')}
          </button>
          <button
            type="button"
            className="nx-btn nx-btn-primary nx-btn-taxes-compact"
            disabled={busy}
            onClick={() => {
              const ty = Number(taxYear);
              if (!Number.isFinite(ty)) return;
              void onSave({
                tax_year: ty,
                submitted_on: submittedOn,
                status,
                note: note.trim() === '' ? null : note,
              });
            }}
          >
            {t('clientOperations.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
