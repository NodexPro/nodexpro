import { useCallback, useRef, useState } from 'react';

export type ClientOperationsModalSavePhase = 'idle' | 'saving' | 'saved' | 'error';

export type ClientOperationsModalSaveUnknownOutcome = {
  kind: 'unknown';
  message: string;
};

function isAbortOrTimeout(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { name?: string; code?: string; message?: string };
  const blob = `${e.name ?? ''} ${e.code ?? ''} ${e.message ?? ''}`.toLowerCase();
  return (
    e.name === 'AbortError' ||
    blob.includes('timeout') ||
    blob.includes('network') ||
    blob.includes('failed to fetch')
  );
}

/**
 * Shared Client Operations modal save: immediate saving chrome, one in-flight
 * command, success checkmark, no false success, keep draft on error.
 */
export function useClientOperationsModalSave(input?: {
  closeOnSuccess?: boolean;
  successHoldMs?: number;
  onClose?: () => void;
}) {
  const [phase, setPhase] = useState<ClientOperationsModalSavePhase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [unknownOutcome, setUnknownOutcome] = useState<ClientOperationsModalSaveUnknownOutcome | null>(
    null,
  );
  const inFlightRef = useRef(false);
  const closeOnSuccess = input?.closeOnSuccess ?? true;
  const successHoldMs = input?.successHoldMs ?? 700;

  const reset = useCallback(() => {
    inFlightRef.current = false;
    setPhase('idle');
    setError(null);
    setUnknownOutcome(null);
  }, []);

  const run = useCallback(
    async (write: () => Promise<void>, runOpts?: { closeOnSuccess?: boolean }) => {
      if (inFlightRef.current || phase === 'saving') return;
      inFlightRef.current = true;
      setPhase('saving');
      setError(null);
      setUnknownOutcome(null);
      try {
        await write();
        setPhase('saved');
        const shouldClose = runOpts?.closeOnSuccess ?? closeOnSuccess;
        window.setTimeout(() => {
          if (shouldClose) input?.onClose?.();
          inFlightRef.current = false;
          setPhase('idle');
        }, successHoldMs);
      } catch (caught) {
        inFlightRef.current = false;
        if (
          caught &&
          typeof caught === 'object' &&
          (caught as { code?: string }).code === 'SAVE_INTERRUPTED'
        ) {
          setPhase('idle');
          return;
        }
        if (isAbortOrTimeout(caught)) {
          setPhase('error');
          setUnknownOutcome({
            kind: 'unknown',
            message: caught instanceof Error ? caught.message : String(caught),
          });
          setError(null);
          return;
        }
        setPhase('error');
        setError(caught instanceof Error ? caught.message : String(caught));
      }
    },
    [closeOnSuccess, input, phase, successHoldMs],
  );

  return {
    phase,
    error,
    unknownOutcome,
    saving: phase === 'saving',
    saved: phase === 'saved',
    busy: phase === 'saving',
    run,
    reset,
  };
}
