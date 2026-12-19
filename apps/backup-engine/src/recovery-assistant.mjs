/**
 * Independent Windows Recovery Assistant contract.
 * Not Desktop Office Vault. Does not call NodexPro, Render, or Vercel.
 */
import { readFile } from 'node:fs/promises';
import { PRODUCTION_REF } from './core/constants.mjs';
import { refuseProductionRestore, restoreVerificationStatuses } from './adapters/restore/isolated-supabase.mjs';
import { parseBackupKey, verifyNxHmac } from './nxb1.mjs';

export const ASSISTANT_STEPS = Object.freeze([
  { id: 'select_archive', title_ru: 'Выбор архива резервной копии' },
  { id: 'enter_key', title_ru: 'Безопасный ввод ключа восстановления' },
  { id: 'check_integrity', title_ru: 'Проверка целостности и совместимости' },
  { id: 'check_resources', title_ru: 'Проверка необходимых ресурсов' },
  { id: 'isolated_restore', title_ru: 'Изолированное восстановление' },
  { id: 'verify', title_ru: 'Проверка восстановленных компонентов' },
  { id: 'report', title_ru: 'Отчёт о восстановлении' },
]);

export function assistantProtectsProduction(target) {
  try {
    refuseProductionRestore(target);
    return true;
  } catch {
    return false;
  }
}

export function assistantResumeState(previous, stepId) {
  const known = new Set(ASSISTANT_STEPS.map((step) => step.id));
  if (!known.has(stepId)) throw new Error('Неизвестный шаг восстановления.');
  const order = ASSISTANT_STEPS.map((step) => step.id);
  const previousId = previous?.step_id;
  const previousIdx = order.indexOf(previousId);
  const nextIdx = order.indexOf(stepId);
  return {
    ...previous,
    step_id: stepId,
    resumed: Boolean(previousId),
    skipped_until: previousIdx >= 0 && nextIdx > previousIdx ? previousId : null,
  };
}

export async function assistantVerifyArchive(archivePath, keyHex) {
  const key = parseBackupKey(keyHex);
  const buf = await readFile(archivePath);
  if (!verifyNxHmac(buf, key)) throw new Error('HMAC архива не совпал. Неверный ключ или повреждённый файл.');
  return { ok: true, bytes: buf.length };
}

export function assistantReport(input) {
  const verification = restoreVerificationStatuses(input.verificationInput || {});
  return {
    language: 'ru',
    production_ref_blocked: PRODUCTION_REF,
    steps: ASSISTANT_STEPS,
    verification,
    full_recovery_verified: verification.full_recovery === 'verified',
    note:
      verification.application_restore === 'blocked_deferred_to_aws'
        ? 'Восстановление API/Web и полного стека отложено до AWS / изолированной лаборатории. PostgreSQL-only не считается полным восстановлением NodexPro.'
        : null,
  };
}
