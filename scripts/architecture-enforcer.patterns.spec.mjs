import test from 'node:test';
import assert from 'node:assert/strict';
import config, { resolveEndpointForMatch, resolveEndpointSummary } from '../architecture-enforcer.config.mjs';

function isCommand(text) {
  return config.allowedCommandEndpointPatterns.some((r) => r.test(text));
}
function isPresentational(text) {
  return config.presentationalConditionAllowPatterns.some((r) => r.test(text));
}
function isOperationalWrite(text) {
  return config.allowedOperationalWriteEndpoints.some((r) => r.test(text));
}
function isOperationalRead(text) {
  return config.allowedOperationalReadEndpoints.some((r) => r.test(text));
}

test('detector: named /commands/<id> is a command (positive)', () => {
  assert.equal(
    isCommand(
      'moduleClientOperationsUpdateClientProfile => (clientId) => `/m/client-operations/clients/${clientId}/profile/commands/update_profile`',
    ),
    true,
  );
  assert.equal(
    isCommand(
      'moduleClientOperationsUpdateClientOfficeStatus => (clientId) => `/m/client-operations/clients/${clientId}/profile/commands/update_client_office_status`',
    ),
    true,
  );
  assert.equal(isCommand('/m/client-operations/clients/x/annual/commands'), true);
});

test('detector: non-command write path is not a command (negative)', () => {
  assert.equal(isCommand('/m/client-operations/clients/x/tax-settings'), false);
  assert.equal(isCommand('normalize-draft'), false);
  assert.equal(isCommand('/api/v1/clients/x'), false);
});

test('detector: presentational status/kind is not RULE_E (negative)', () => {
  assert.equal(isPresentational("kind === 'status'"), true);
  assert.equal(isPresentational("profileSaveState.status === 'saving'"), true);
  assert.equal(isPresentational("auth.status === 'authenticated'"), true);
  assert.equal(isPresentational("e.code === 'document_file_unavailable'"), true);
  assert.equal(isPresentational('d.actions.can_send'), true);
});

test('detector: domain status derivation is RULE_E (positive)', () => {
  const testText = "row.status === 'completed' || row.status === 'missing'";
  assert.equal(isPresentational(testText), false);
  assert.equal(config.semanticFields.some((k) => new RegExp(`\\b${k}\\b`, 'i').test(testText)), true);
});

test('detector: reveal-software-secret is operational write (positive); tax settings is not (negative)', () => {
  assert.equal(
    isOperationalWrite(
      'moduleClientOperationsAccountingRevealSoftwareSecret => `/m/client-operations/clients/${clientId}/accounting-settings/reveal-software-secret`',
    ),
    true,
  );
  assert.equal(isOperationalWrite('moduleClientOperationsTaxSettings'), false);
  assert.equal(isOperationalWrite('moduleClientOperationsAccountingSettingsTab'), false);
});

test('detector: signed file blob / annual file open is operational read (positive); case GET is not (negative)', () => {
  assert.equal(isOperationalRead('fetchSignedFileBlob(url)'), true);
  assert.equal(isOperationalRead('moduleClientOperationsAnnualFileOpen'), true);
  assert.equal(isOperationalRead('moduleClientOperationsCase(clientId)'), false);
});

test('detector: CallExpression summaries stay as call-site text, not helper bodies', () => {
  const endpointMap = new Map([
    [
      'moduleClientOperationsUpdateClientProfile',
      '(clientId) => `/m/client-operations/clients/${clientId}/profile/commands/update_profile`',
    ],
    [
      'moduleClientOperationsVehicleFleetItemModal',
      '(clientId: string, vehicleId?: string | null) => { return "/item-modal"; }',
    ],
  ]);
  const callSite = 'moduleClientOperationsVehicleFleetItemModal(clientId, vehicleId ?? undefined)';
  const commandCall = 'moduleClientOperationsUpdateClientProfile(requestClientId)';
  assert.equal(
    resolveEndpointSummary({ type: 'CallExpression' }, callSite, 'moduleClientOperationsVehicleFleetItemModal', endpointMap),
    callSite,
  );
  const commandMatch = resolveEndpointForMatch(
    { type: 'CallExpression' },
    commandCall,
    'moduleClientOperationsUpdateClientProfile',
    endpointMap,
  );
  assert.match(commandMatch, /\/commands\//);
  assert.equal(config.allowedCommandEndpointPatterns.some((r) => r.test(commandMatch)), true);
});
