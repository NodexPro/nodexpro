/**
 * A timed-out write is not proof that the command did not commit.
 * Financial commands must not auto-retry. Unknown outcome is a distinct code.
 */

export type CommandTimeoutOutcome = 'timeout_before_write' | 'outcome_unknown';

export function classifyCommandTimeout(input: {
  method: string;
  writeStarted: boolean;
  financial: boolean;
}): CommandTimeoutOutcome {
  if (!input.writeStarted) return 'timeout_before_write';
  return 'outcome_unknown';
}

export function publicCommandTimeoutPayload(outcome: CommandTimeoutOutcome): {
  status: 503 | 504;
  code: 'COMMAND_TIMEOUT' | 'COMMAND_OUTCOME_UNKNOWN';
  message: string;
  retry_safe: boolean;
} {
  if (outcome === 'timeout_before_write') {
    return {
      status: 504,
      code: 'COMMAND_TIMEOUT',
      message: 'The request timed out before a write started. You may retry.',
      retry_safe: true,
    };
  }
  return {
    status: 503,
    code: 'COMMAND_OUTCOME_UNKNOWN',
    message:
      'The request timed out after a write may have started. Do not retry automatically. Refresh and confirm before sending the same command again.',
    retry_safe: false,
  };
}

export function isUnsafeFinancialRetry(input: {
  method: string;
  financial: boolean;
  outcomeUnknown: boolean;
}): boolean {
  if (!input.financial) return false;
  const method = String(input.method ?? '').toUpperCase();
  if (method === 'GET' || method === 'HEAD') return false;
  return input.outcomeUnknown || method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE';
}
