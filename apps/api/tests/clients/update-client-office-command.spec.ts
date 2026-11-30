/**
 * Named update_client returns the office Clients list aggregate after write.
 * Source contract — no live DB.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const commands = readFileSync(join(dir, '../../src/domains/clients/clients-commands.service.ts'), 'utf8');
const service = readFileSync(join(dir, '../../src/domains/clients/clients.service.ts'), 'utf8');
const routes = readFileSync(join(dir, '../../src/domains/clients/clients.routes.ts'), 'utf8');

test('update_client is a named command that refreshes the Clients list aggregate', () => {
  assert.match(routes, /commands\/update_client/);
  assert.match(routes, /executeUpdateClientCommand/);
  assert.match(commands, /upsertClientListBusinessType/);
  assert.match(commands, /listClients\(ctx, orgId, listQuery\)/);
  assert.match(commands, /clients_list/);
  assert.match(commands, /pickClientsListQuery/);
  assert.doesNotMatch(commands, /method: 'PATCH'/);
});

test('business type and contact fields persist only for the org-scoped client', () => {
  const upsert = service.slice(
    service.indexOf('export async function upsertClientListBusinessType'),
    service.indexOf('export async function archiveClient'),
  );
  assert.match(upsert, /assertOrg\(ctx, orgId\)/);
  assert.match(upsert, /assertClientsWrite\(ctx\)/);
  assert.match(upsert, /assertCanAccessClientFromContext\(ctx, clientId\)/);
  assert.match(upsert, /\.eq\('organization_id', orgId\)/);
  assert.match(upsert, /\.eq\('client_id', clientId\)/);
  assert.match(upsert, /mapImportedBusinessType/);
  assert.match(service, /assertEmailFormat\(email\)/);
});

test('updateClient patches only defined keys so omitted fields are not blanked', () => {
  const update = service.slice(
    service.indexOf('export async function updateClient'),
    service.indexOf('export async function upsertClientListBusinessType'),
  );
  assert.match(update, /if \(body\.email !== undefined\)/);
  assert.match(update, /if \(body\.phone !== undefined\)/);
  assert.match(update, /if \(body\.website !== undefined\)/);
  assert.match(update, /AUDIT_ACTIONS\.CLIENT_UPDATED/);
  assert.doesNotMatch(update, /legal_name: null,\s*external_code: null/);
});
