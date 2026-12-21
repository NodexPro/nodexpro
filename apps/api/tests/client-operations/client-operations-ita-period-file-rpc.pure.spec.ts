/**
 * ITA period file: prefer 274 when present, restore 215 when 274 is not migrated.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isMissingItaPeriodFileRpc,
  itaPeriodFileRpcBusinessError,
  shouldFallbackItaPeriodFileToLegacyRpc,
} from '../../src/domains/client-operations/client-operations-filing-command.pure.js';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '../../src/domains/client-operations');

test('missing 274 falls back to 215; timeout, 215-only, and business errors do not', () => {
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: 'PGRST202',
      message:
        'Could not find the function public.file_client_operations_period_income_tax_advance_obligation_with_filed_event in the schema cache',
    }),
    true,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: '42883',
      message:
        'function file_client_operations_period_income_tax_advance_obligation_with_filed_event does not exist',
    }),
    true,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: 'PGRST202',
      message: 'Could not find the function in the schema cache',
    }),
    true,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: '42883',
      message:
        'function file_client_operations_period_income_tax_advance_obligation does not exist',
    }),
    false,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: 'P0001',
      message: 'ITA_FILE_NOT_READY',
    }),
    false,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: '57014',
      message: 'canceling statement due to statement timeout',
    }),
    false,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: 'PGRST202',
      message: 'Timed out waiting for the function',
    }),
    false,
  );
  assert.equal(
    shouldFallbackItaPeriodFileToLegacyRpc({
      code: '08P01',
      message: 'connection terminated',
    }),
    false,
  );
  assert.equal(shouldFallbackItaPeriodFileToLegacyRpc(null), false);
});

test('ITA missing-RPC and business maps stay the 215 production codes', () => {
  assert.equal(
    isMissingItaPeriodFileRpc({
      code: 'PGRST202',
      message: 'Could not find the function',
    }),
    true,
  );
  assert.equal(itaPeriodFileRpcBusinessError('ITA_FILE_NOT_READY')?.code, 'OBLIGATION_NOT_READY');
  assert.equal(
    itaPeriodFileRpcBusinessError('ITA_FILE_PERIOD_MISMATCH')?.code,
    'OBLIGATION_PERIOD_MISMATCH',
  );
  assert.equal(itaPeriodFileRpcBusinessError('ITA_FILE_INVALID_ARGS')?.code, 'ITA_PERIOD_NOT_FILEABLE');
});

test('215 fallback is sequential after a missing 274 and keeps 14.12 audit plus Work Engine emit', () => {
  const core = readFileSync(join(srcDir, 'client-obligations-tasks-core.service.ts'), 'utf8');
  const ita = core.slice(
    core.indexOf('export async function fileClientOperationsPeriodIncomeTaxAdvanceObligation'),
    core.indexOf('export async function compensateClientOperationsPeriodVatFiling'),
  );
  assert.match(ita, /file_client_operations_period_income_tax_advance_obligation_with_filed_event/);
  const first274 = ita.indexOf('file_client_operations_period_income_tax_advance_obligation_with_filed_event');
  const fallbackAt = ita.indexOf('shouldFallbackItaPeriodFileToLegacyRpc');
  assert.ok(first274 >= 0 && fallbackAt > first274);
  assert.match(
    ita.slice(fallbackAt),
    /rpc\(\s*'file_client_operations_period_income_tax_advance_obligation'\s*,/,
  );
  assert.doesNotMatch(ita, /Promise\.all\([\s\S]*file_client_operations_period_income_tax_advance_obligation/);
  assert.match(ita, /CLIENT_OPERATIONS_PERIOD_ITA_OBLIGATION_FILED/);
  assert.doesNotMatch(ita, /emitObligationFiledWorkEvent/);

  const commands = readFileSync(join(srcDir, 'client-operations-registry-custom-columns.service.ts'), 'utf8');
  const itaCall = commands.indexOf(
    'const filed = await fileClientOperationsPeriodIncomeTaxAdvanceObligation',
  );
  assert.ok(itaCall >= 0);
  const itaReport = commands.slice(itaCall, itaCall + 900);
  assert.match(itaReport, /emitObligationFiledWorkEvent/);
  assert.ok(itaReport.indexOf('emitObligationFiledWorkEvent') > 0);
});
