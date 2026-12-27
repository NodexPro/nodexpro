/**
 * מסמכים tab — presentation contract only (no document mutations).
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const docsSrc = readFileSync(join(dir, '../src/components/ClientDocumentsTab.tsx'), 'utf8');
const docsCss = readFileSync(join(dir, '../src/styles/nx-workspace-documents-tab.css'), 'utf8');
const baseCss = readFileSync(join(dir, '../src/styles/nx-client-documents-tab.css'), 'utf8');
const premium = readFileSync(join(dir, '../src/styles/nx-workspace-modal-premium.css'), 'utf8');
const panelSrc = readFileSync(join(dir, '../src/components/ClientWorkspacePanel.tsx'), 'utf8');
const taxesCss = readFileSync(join(dir, '../src/styles/nx-workspace-taxes-tab.css'), 'utf8');
const nestedCss = readFileSync(join(dir, '../src/styles/nx-workspace-nested-dialogs.css'), 'utf8');

test('Documents tab still reads the case aggregate and writes named document commands', () => {
  assert.match(docsSrc, /documentsTab\.folders_grid\.folders/);
  assert.match(docsSrc, /documentsTab\.open_folder/);
  assert.match(docsSrc, /documentsTab\.permissions\.can_edit/);
  assert.match(docsSrc, /moduleClientOperationsDocumentsCommands/);
  assert.match(docsSrc, /onCaseUpdated\(out\)/);
  for (const type of [
    'open_client_document_folder',
    'create_client_document_folder',
    'rename_client_document_folder',
    'archive_or_delete_client_document_folder',
    'upload_client_document',
    'delete_client_document',
  ]) {
    assert.match(docsSrc, new RegExp(type));
  }
  assert.doesNotMatch(docsSrc, /method:\s*'PATCH'/);
});

test('Documents premium skin is scoped to the workspace modal Documents interior', () => {
  assert.match(docsSrc, /nx-workspace-documents-tab\.css/);
  assert.match(docsSrc, /nx-cdocs-root nx-ws-documents/);
  assert.match(docsCss, /\.nx-modal\.nx-workspace-modal \.nx-ws-documents/);
  assert.match(docsCss, /background:\s*transparent/);
  assert.match(docsCss, /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/);
  assert.match(docsCss, /overflow-y:\s*auto/);
  assert.doesNotMatch(docsCss, /display:\s*none/);
  assert.doesNotMatch(docsCss, /createPortal|translateY\(max\(-60px/);
  assert.match(baseCss, /\.nx-cdocs-root/);
});

test('Documents folder open is instant when loaded and non-blocking when a command is required', () => {
  assert.match(docsSrc, /documentsTab\.open_folder\?\.folder_id === folder\.folder_id/);
  assert.match(
    docsSrc,
    /open_client_document_folder',\s*\{\s*folder_id: folder\.folder_id\s*\},\s*\{\s*skipBusy: true\s*\}/,
  );
  assert.match(docsSrc, /setFolderPanelDismissed\(false\)/);
  assert.match(docsSrc, /WorkspaceNestedDialogClose/);
  assert.doesNotMatch(docsSrc, /open_client_document_folder',\s*\{\s*folder_id: folder\.folder_id\s*\}\)/);
  assert.match(docsSrc, /folder_name_key: folder\.name_key/);
  assert.match(docsSrc, /openFolderView\?\.folder_name_key \?\? pendingOpenFolder\?\.folder_name_key/);
});

test('Documents folder overlay uses the nested glass close control and Arial', () => {
  assert.match(docsSrc, /nx-cdocs-folder-panel-close/);
  assert.match(docsSrc, /WorkspaceNestedDialogClose/);
  assert.doesNotMatch(docsSrc, /onClick=\{closeFolder\}>\s*סגירה/);
  assert.match(docsCss, /font-family:\s*Arial, sans-serif/i);
  assert.match(nestedCss, /font-family:\s*Arial, sans-serif/);
  assert.match(
    docsCss,
    /linear-gradient\(180deg, rgba\(23, 84, 122, 0\.38\) 0%, rgba\(16, 45, 73, 0\.44\) 100%\)/,
  );
  assert.match(docsSrc, /nx-cdocs-folder-count/);
  assert.doesNotMatch(docsSrc, /nx-cdocs-folder-updated/);
  const docsTypes = readFileSync(join(dir, '../src/components/client-documents-tab-types.ts'), 'utf8');
  assert.match(docsTypes, /last_updated_display_he/);
});

test('Documents folder titles and nested panel force Arial Bold instead of ExtraBold serif fallback', () => {
  assert.match(docsCss, /\.nx-cdocs-folder-name[\s\S]*font-family: Arial, sans-serif !important/);
  assert.match(docsCss, /\.nx-cdocs-folder-panel,[\s\S]*font-family: Arial, sans-serif !important/);
  assert.match(baseCss, /\.nx-cdocs-folder-name \{[\s\S]*font-family: Arial, sans-serif;[\s\S]*font-weight: 700/);
  assert.match(baseCss, /\.nx-cdocs-folder-panel-title \{[\s\S]*font-family: Arial, sans-serif;[\s\S]*font-weight: 700/);
});

test('Client Details, Taxes, portal and raise are not altered by the Documents restyle', () => {
  assert.match(panelSrc, /createPortal\(\s*overlay,\s*document\.body\s*\)/);
  assert.match(
    premium,
    /transform:\s*translateY\(\s*max\(\s*-60px,\s*calc\(\s*16px\s*-\s*50dvh\s*\+\s*50%\s*\)\s*\)\s*\)/,
  );
  assert.doesNotMatch(premium, /nx-ws-documents/);
  assert.doesNotMatch(taxesCss, /nx-ws-documents/);
  assert.match(panelSrc, /activeTab === 'documents'/);
  assert.match(panelSrc, /ClientDocumentsTab/);
});
