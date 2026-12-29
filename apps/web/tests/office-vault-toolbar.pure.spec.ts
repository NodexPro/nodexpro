import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

test('Client Operations header renders Archive from backend office_vault_entry', () => {
  const view = readFileSync(join(root, 'src/components/client-operations/ClientOperationsRegistryView.tsx'), 'utf8');
  assert.match(view, /client-operations-office-vault-button/);
  assert.match(view, /officeVaultEntry/);
  assert.match(view, /vaultEntry\.enabled/);
  assert.doesNotMatch(view, /roleIsOwner/);
  assert.doesNotMatch(view, /role_code === 'owner'/);
});

test('Archive and ToDo buttons share an equal-width pair', () => {
  const css = readFileSync(join(root, 'src/styles/nx-client-operations-todo.css'), 'utf8');
  assert.match(css, /nx-co-app-header__action-pair/);
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\)/);
});

test('Header order is workspace, Archive, then task list', () => {
  const view = readFileSync(join(root, 'src/components/client-operations/ClientOperationsRegistryView.tsx'), 'utf8');
  const cluster = view.slice(view.indexOf('nx-co-app-header__end-cluster'));
  const workspaceAt = cluster.indexOf('{workspaceSelector}');
  const archiveAt = cluster.indexOf('client-operations-office-vault-button');
  const todoAt = cluster.indexOf('client-operations-todo-list-button');
  assert.ok(workspaceAt >= 0 && archiveAt > workspaceAt && todoAt > archiveAt);
});

test('Hebrew Archive label is ארכיון and owner-only tooltip key exists', () => {
  const he = JSON.parse(readFileSync(join(root, 'src/i18n/he.json'), 'utf8')) as {
    officeVault: { archive: string; ownerOnly: string };
  };
  assert.equal(he.officeVault.archive, 'ארכיון');
  assert.equal(he.officeVault.ownerOnly, 'הגישה לארכיון זמינה לבעל המשרד בלבד');
});

test('Russian catalog includes Archive and ToDo list strings', () => {
  const ru = JSON.parse(readFileSync(join(root, 'src/i18n/ru.json'), 'utf8')) as {
    officeVault: { archive: string };
    clientOperations: { todo: { list: string } };
  };
  assert.equal(ru.officeVault.archive, 'Архив');
  assert.equal(ru.clientOperations.todo.list, 'Список задач');
});
