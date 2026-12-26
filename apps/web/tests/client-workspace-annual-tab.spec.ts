/**
 * דוח שנתי / הצהרת הון — presentation contract only (no tax calculations).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const annualSrc = readFileSync(join(dir, '../src/components/ClientAnnualReportTab.tsx'), 'utf8');
const annualCss = readFileSync(join(dir, '../src/styles/nx-workspace-annual-tab.css'), 'utf8');
const annualBase = readFileSync(join(dir, '../src/styles/nx-annual-report-tab.css'), 'utf8');
const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
const panelSrc = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
const appSrc = readFileSync(join(dir, '../src/App.tsx'), 'utf8');
const registrySrc = readFileSync(join(dir, '../src/pages/ClientOperationsRegistry.tsx'), 'utf8');
const caseSrc = readFileSync(join(dir, '../src/pages/ClientOperationsClientCase.tsx'), 'utf8');
const taxesCss = readFileSync(join(dir, '../src/styles/nx-workspace-taxes-tab.css'), 'utf8');

test('Annual and capital-declaration tabs still render aggregate sections and named commands', () => {
  assert.match(annualSrc, /annualTab\.status_card_title_he/);
  assert.match(annualSrc, /annualTab\.documents_table/);
  assert.match(annualSrc, /annualTab\.submissions_table/);
  assert.match(annualSrc, /annualTab\.notes_card/);
  assert.match(annualSrc, /annualTab\.visibility\.show_documents/);
  assert.match(annualSrc, /moduleClientOperationsAnnualCommands/);
  assert.match(annualSrc, /onCaseUpdated/);
  for (const cmd of [
    'update_annual_notes',
    'add_annual_document_row',
    'remove_annual_document_row',
    'add_annual_submission_date',
    'update_annual_submission_date',
  ]) {
    assert.match(annualSrc, new RegExp(cmd));
  }
  assert.doesNotMatch(annualSrc, /method:\s*'PATCH'/);
  assert.match(annualSrc, /annualTab\.client_document_list/);
  assert.match(annualSrc, /generate_client_document_list_pdf/);
  assert.match(annualSrc, /send_client_document_list_via_docflow/);
  assert.match(annualSrc, /activeDocuments\.summary\.missing_count/);
  assert.match(annualSrc, /activeDocuments\.summary\.unreceived_count/);
  assert.match(annualSrc, /activeDocuments\.summary\.unreceived_label_he/);
  assert.match(annualSrc, /activeDocuments\.summary\.missing_label_key/);
  assert.match(annualSrc, /activeDocuments\.summary\.total_label_key/);
  assert.match(annualSrc, /localizeSystemLabel\(\s*t,\s*row\?\.document_name_key,\s*name,\s*lang/);
  assert.doesNotMatch(annualSrc, /rows\.filter\(\(r\) => r\.status === 'missing'\)/);
  assert.doesNotMatch(annualSrc, /status !== 'completed'/);
  assert.match(annualSrc, /yearView\?\.missing_documents/);
  assert.doesNotMatch(annualSrc, /missing_count:\s*rows\.length/);
  assert.doesNotMatch(annualSrc, /unreceived_count:\s*rows\.length/);
});

test('Annual premium skin is scoped to the workspace modal and reused for הצהרת הון', () => {
  assert.match(annualSrc, /nx-workspace-annual-tab\.css/);
  assert.match(annualSrc, /nx-annual-root nx-ws-annual/);
  assert.match(panelSrc, /activeTab === 'annual'/);
  assert.match(panelSrc, /activeTab === 'equity'/);
  assert.match(panelSrc, /capital_declaration_tab/);
  assert.match(annualCss, /\.nx-modal\.nx-workspace-modal \.nx-ws-annual/);
  assert.match(annualCss, /background:\s*transparent/);
  assert.match(annualCss, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/);
  assert.match(annualCss, /overflow-y:\s*auto/);
  assert.match(annualCss, /col\.nx-annual-col--note/);
  assert.match(annualCss, /box-sizing:\s*border-box/);
  assert.match(annualSrc, /nx-annual-note-inp/);
  assert.doesNotMatch(annualCss, /createPortal|translateY\(max\(-60px/);
  assert.match(annualBase, /\.nx-annual-root/);
});

test('capital archive folders stay linked to instances and default open', () => {
  assert.match(annualSrc, /annualTab\.capital_workspace/);
  assert.match(annualSrc, /data-instance-id=\{entry\.instance_id\}/);
  assert.match(annualSrc, /annual-tab-capital-folder-\$\{entry\.sequence_no\}/);
  assert.match(annualSrc, /show_legacy_capital_folders/);
  assert.match(annualSrc, /file\.actions\?\.can_preview \?\? file\.can_open/);
});

test('Annual tab renders backend filing years, separate document readiness, and archive folders at the bottom', () => {
  assert.match(annualSrc, /annualTab\.filing_years/);
  assert.match(annualSrc, /select_annual_working_tax_year/);
  assert.match(annualSrc, /annual-tab-year-tabs/);
  assert.match(annualSrc, /selectYearTab/);
  assert.doesNotMatch(annualSrc, /void postCmd\('select_annual_working_tax_year'/);
  assert.match(annualSrc, /show_working_checklist/);
  assert.match(annualSrc, /annual-tab-filed-confirmation/);
  assert.match(annualSrc, /annual-tab-document-readiness/);
  assert.match(annualSrc, /AnnualArchiveFolders/);
  assert.match(annualSrc, /annual-tab-logical-folders/);
  const foldersIdx = annualSrc.indexOf('<AnnualArchiveFolders');
  const docsIdx = annualSrc.indexOf('annualTab.visibility.show_documents');
  const notesIdx = annualSrc.indexOf('annualTab.visibility.show_notes');
  assert.ok(docsIdx > 0 && notesIdx > docsIdx && foldersIdx > notesIdx);
  assert.match(annualBase, /font-family:\s*Arial/);
  assert.match(annualCss, /font-family:\s*Arial/);
  assert.match(annualBase, /\.nx-annual-logical-folder \{[\s\S]*?linear-gradient\(180deg, rgba\(8, 38, 82/);
  const he = readFileSync(join(dir, '../src/i18n/he.json'), 'utf8');
  assert.match(he, /"notFiledStatus": "לא הוגש"/);
  assert.match(he, /"documentReadiness"/);
  assert.doesNotMatch(annualSrc, /new Date\(\)\.getFullYear\(\)/);
});

test('Client Operations route never stays on a blank page: error boundary, retry, no unauthenticated null', () => {
  assert.match(appSrc, /ClientOperationsRouteErrorBoundary/);
  assert.match(registrySrc, /auth\.status !== 'authenticated'/);
  assert.doesNotMatch(registrySrc, /if \(auth\.status !== 'authenticated'\) return null;/);
  assert.match(caseSrc, /client-operations-case-error/);
  assert.match(caseSrc, /clientOperations\.retry/);
});

test('year switch uses in-aggregate year_views and does not reload the client case on tab click', () => {
  assert.match(annualSrc, /annualTab\.year_views/);
  assert.match(annualSrc, /persistWorkingYear/);
  assert.match(annualSrc, /resolveDisplayedAnnualTaxYear/);
  assert.match(annualSrc, /if \(apply && tabInstanceAliveRef\.current\) onCaseUpdated\(out\)/);
  assert.match(annualSrc, /isAnnualBoard \? null : annualTab\.filing_status/);
  assert.match(annualSrc, /annual-tab-filing-status-loading/);
  const persistSlice = annualSrc.slice(
    annualSrc.indexOf('const persistWorkingYear'),
    annualSrc.indexOf('const onFileChange'),
  );
  assert.doesNotMatch(persistSlice, /moduleClientOperationsCase\(/);
});

test('filed year uses available width; hidden checklist does not leave an empty column', () => {
  assert.match(annualSrc, /nx-annual-dashboard\$\{showMissingProblem \? '' : ' is-single'\}/);
  assert.match(annualSrc, /nx-annual-lower\$\{/);
  assert.match(annualSrc, /is-single/);
  assert.doesNotMatch(annualSrc, /show_submissions \? \([\s\S]*\) : \(\s*<div \/>\s*\)/s);
  assert.match(annualBase, /\.nx-annual-dashboard\.is-single/);
  assert.match(annualBase, /\.nx-annual-lower\.is-single/);
  assert.match(annualBase, /\.nx-annual-notes-ta \{[\s\S]*min-height:\s*88px/);
  assert.match(annualBase, /\.nx-annual-lower \{[\s\S]*align-items:\s*start/);
  const foldersIdx = annualSrc.indexOf('<AnnualArchiveFolders');
  const notesIdx = annualSrc.indexOf('annualTab.visibility.show_notes');
  const checklistIdx = annualSrc.indexOf('{showChecklist ? (');
  assert.ok(checklistIdx > 0 && notesIdx > checklistIdx && foldersIdx > notesIdx);
});

test('working checklist heading uses the selected tax year and hides when the year is filed', () => {
  assert.match(annualSrc, /documentsForTaxYear/);
  assert.match(annualSrc, /annual-tab-documents-year-heading/);
  assert.match(annualSrc, /show_working_checklist/);
  assert.match(annualSrc, /fillI18n\([\s\S]*year: displayedYear/);
  const he = readFileSync(join(dir, '../src/i18n/he.json'), 'utf8');
  assert.match(he, /"documentsForTaxYear": "מסמכים לשנת מס \{\{year\}\}"/);
  const headingIdx = annualSrc.indexOf('annual-tab-documents-year-heading');
  const checklistIdx = annualSrc.indexOf('{showChecklist ? (');
  assert.ok(checklistIdx > 0 && headingIdx > checklistIdx);
});

test('older tax year uses the existing named command and archive stays independent of the selected tab', () => {
  assert.match(annualSrc, /annualTab\.older_tax_years/);
  assert.match(annualSrc, /annual-tab-older-year-select/);
  assert.match(annualSrc, /select_annual_working_tax_year/);
  assert.match(annualSrc, /AnnualArchiveFolders/);
  assert.match(annualSrc, /annualTab\.year_folders/);
  assert.doesNotMatch(annualSrc, /getFullYear\(/);
  const foldersIdx = annualSrc.indexOf('<AnnualArchiveFolders');
  const olderIdx = annualSrc.indexOf('annual-tab-older-year-select');
  const notesIdx = annualSrc.indexOf('annualTab.visibility.show_notes');
  assert.ok(olderIdx > 0 && notesIdx > olderIdx && foldersIdx > notesIdx);
});

test('capital tab shows pending due date, history submitted_on, and Arial without the bottom archive duplicate', () => {
  assert.match(annualSrc, /set_capital_declaration_operational_target_date/);
  assert.match(annualSrc, /displayedPendingIsoDate/);
  assert.match(annualSrc, /pendingDueDate/);
  assert.match(annualSrc, /capital-tab-history-panel/);
  assert.match(annualSrc, /capital-history-submitted-\$\{entry\.sequence_no\}/);
  assert.match(annualSrc, /readyForNewCapital/);
  assert.match(annualSrc, /nx-capital-receipt-hint/);
  assert.match(annualSrc, /row\.receipt_hint_key/);
  assert.match(annualCss, /data-tab-key='capital_declaration'[\s\S]*font-family:\s*Arial/);
  assert.match(annualCss, /nx-capital-receipt-hint/);
  assert.match(annualCss, /#ffffff/);
  assert.doesNotMatch(
    annualCss,
    /data-tab-key='capital_declaration'[\s\S]*nx-annual-doc-row--missing[\s\S]*#fecaca/,
  );
  const he = readFileSync(join(dir, '../src/i18n/he.json'), 'utf8');
  assert.match(he, /"fileAttachedNotMarked": "לא סומן כהתקבל"/);
  assert.match(he, /"readyForNewCapital": "מוכן להצהרת הון חדשה"/);
  assert.match(he, /"capitalHistory": "היסטוריה"/);
});

test('capital PDF button sits next to add-document and collection status shares a row with days left', () => {
  assert.match(annualSrc, /annualTab\.client_document_list/);
  assert.match(annualSrc, /data-testid="annual-client-document-list-open"/);
  const addIdx = annualSrc.indexOf('activeDocuments.add_custom_enabled');
  const pdfIdx = annualSrc.indexOf('annual-client-document-list-open');
  assert.ok(addIdx > 0 && pdfIdx > addIdx);
  assert.match(annualSrc, /nx-capital-status-deadline-row/);
  assert.match(annualSrc, /nx-annual-status-sep/);
  assert.match(annualSrc, /annualTab\.deadline_info\.days_left/);
  assert.match(annualCss, /nx-capital-status-deadline-row/);
  assert.doesNotMatch(
    annualCss,
    /data-tab-key='capital_declaration'[\s\S]*nx-annual-status-chip--yellow[\s\S]*#fffbeb/,
  );
  assert.match(annualCss, /data-tab-key='capital_declaration'[\s\S]*nx-annual-status-missing/);
  assert.match(annualBase, /nx-annual-status-missing \{[\s\S]*#f3f4f6/);
});

test('capital attach uses this tab version, retries 409 once, and does not treat upload as success', () => {
  assert.match(annualSrc, /expected_version: expectedVersionRef.current/);
  assert.match(annualSrc, /tab_scope: annualTab.tab_key/);
  assert.match(annualSrc, /isAnnualVersionConflict/);
  assert.match(annualSrc, /annualConflictPayloadFromError/);
  assert.match(annualSrc, /conflictPayload\.can_retry/);
  assert.doesNotMatch(annualSrc, /moduleClientOperationsCase\(/);
  assert.doesNotMatch(annualSrc, /mayRetryAnnualCommandAfterVersionConflict/);
  assert.match(annualSrc, /row\.badge_class/);
  assert.doesNotMatch(annualSrc, /optimisticReceived/);
  assert.match(annualSrc, /annualTabVersionFromCase\(out, annualTab.tab_key\)/);
  assert.match(annualSrc, /isAnnualDocumentRowBusy/);
  const attachSlice = annualSrc.slice(annualSrc.indexOf('const attachUploadedFile'));
  assert.match(attachSlice, /begin_annual_document_direct_upload/);
  assert.match(attachSlice, /row_id: target.id/);
  assert.match(attachSlice, /upload_session_id/);
  assert.match(attachSlice, /putFileToSignedUploadUrl/);
  assert.match(attachSlice, /completeDirectUpload/);
  assert.match(attachSlice, /fallbackBase64Upload/);
  assert.match(annualSrc, /moduleClientOperationsAnnualUpload/);
  assert.match(attachSlice, /applyReturnedCase\(out\)/);
  assert.match(annualSrc, /nx-annual-received-check/);
  assert.match(annualSrc, /data-tab-key=\{annualTab.tab_key\}/);
  assert.match(annualCss, /nx-annual-status-chip--red/);
  assert.match(annualCss, /nx-annual-received-check/);
  assert.match(annualBase, /nx-annual-status-missing-alert/);
});

test('annual documents are white Arial with backend not-received hint and hover/keyboard tooltip', () => {
  assert.match(annualSrc, /nx-annual-doc-info/);
  assert.match(annualSrc, /row\.receipt_hint_key/);
  assert.match(annualSrc, /toggle_annual_document_received/);
  assert.doesNotMatch(annualSrc, /title=\{localizeSystemLabel\(t, row\.description_key/);
  assert.match(annualSrc, /role="tooltip"/);
  assert.match(annualSrc, /aria-describedby=\{`annual-doc-tip-\$\{row\.row_id\}`\}/);
  assert.match(annualCss, /data-tab-key='annual_report'[\s\S]*font-family:\s*Arial/);
  assert.match(annualCss, /\.nx-annual-doc-info[\s\S]*color:\s*#ffffff/);
  assert.match(annualCss, /\.nx-annual-doc-name[\s\S]*color:\s*#ffffff/);
  assert.match(annualCss, /nx-annual-doc-row--warning[\s\S]*background:\s*transparent/);
  assert.match(annualCss, /\.nx-annual-doc-info:hover \.nx-annual-doc-tooltip/);
  assert.match(annualCss, /\.nx-annual-doc-info:focus-visible \.nx-annual-doc-tooltip/);
});

test('Taxes interior and portal/raise are not altered by the Annual restyle', () => {
  assert.match(panelSrc, /createPortal\(\s*overlay,\s*document\.body\s*\)/);
  assert.match(
    premium,
    /transform:\s*translateY\(\s*max\(\s*-60px,\s*calc\(\s*16px\s*-\s*50dvh\s*\+\s*50%\s*\)\s*\)\s*\)/,
  );
  assert.doesNotMatch(premium, /nx-ws-annual/);
  assert.doesNotMatch(taxesCss, /nx-ws-annual/);
  assert.match(taxesCss, /nx-ws-taxes-card/);
});

test('annual file preview opens a blank tab synchronously then shows a blob URL', () => {
  const helperSrc = readFileSync(join(dir, '../src/lib/open-storage-file-blob.ts'), 'utf8');
  assert.match(annualSrc, /openBlankPreviewTab/);
  assert.match(annualSrc, /showBlobInPreviewTab/);
  assert.match(annualSrc, /downloadBlobFile/);
  assert.match(annualSrc, /fetchSignedFileBlob/);
  assert.match(annualSrc, /clientOperations\.documents\.previewBlocked/);
  assert.doesNotMatch(annualSrc, /window\.open\(url/);
  assert.doesNotMatch(annualSrc, /location\.href\s*=/);
  assert.doesNotMatch(annualSrc, /link\.href = url/);
  assert.match(helperSrc, /window\.open\('about:blank', '_blank'\)/);
  assert.match(helperSrc, /URL\.createObjectURL/);
  assert.match(helperSrc, /revokeObjectURL/);
  assert.match(helperSrc, /tab\.location\.replace\(blobUrl\)/);
  assert.match(helperSrc, /link\.download/);
  const openIdx = annualSrc.indexOf('const previewTab = download ? null : openBlankPreviewTab()');
  const awaitIdx = annualSrc.indexOf('await apiJson', openIdx);
  assert.ok(openIdx > 0 && awaitIdx > openIdx);
});
