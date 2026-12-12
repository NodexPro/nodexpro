import type { ClientOperationsModalSavePhase, ClientOperationsModalSaveUnknownOutcome } from './useClientOperationsModalSave';

type Props = {
  phase: ClientOperationsModalSavePhase;
  error: string | null;
  unknownOutcome: ClientOperationsModalSaveUnknownOutcome | null;
  onSave: () => void;
  onCancel: () => void;
  saveLabel: string;
  savingLabel: string;
  savedLabel: string;
  cancelLabel: string;
  unknownLabel: string;
  disabled?: boolean;
};

export function ClientOperationsModalSaveChrome({
  phase,
  error,
  unknownOutcome,
  onSave,
  onCancel,
  saveLabel,
  savingLabel,
  savedLabel,
  cancelLabel,
  unknownLabel,
  disabled,
}: Props) {
  const saving = phase === 'saving';
  const saved = phase === 'saved';
  return (
    <>
      {error ? (
        <div className="nx-alert-error" role="alert">
          {error}
        </div>
      ) : null}
      {unknownOutcome ? (
        <div className="nx-co-save-unknown" role="status">
          {unknownLabel}
        </div>
      ) : null}
      <div className="nx-modal-footer nx-tax-nested-modal-footer">
        <button
          type="button"
          className={`nx-btn nx-btn-primary nx-btn-taxes-compact nx-co-save-btn${saved ? ' is-saved' : ''}`}
          onClick={onSave}
          disabled={disabled || saving || saved}
          aria-busy={saving}
          aria-label={saved ? savedLabel : saving ? savingLabel : saveLabel}
        >
          <span className="nx-co-save-btn__label">{saving ? savingLabel : saveLabel}</span>
          {saved ? (
            <span className="nx-co-save-btn__check" role="status" aria-live="polite" aria-label={savedLabel}>
              <span className="nx-co-save-success__check" aria-hidden="true">
                ✓
              </span>
            </span>
          ) : null}
        </button>
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
          onClick={onCancel}
          disabled={saving}
        >
          {cancelLabel}
        </button>
      </div>
    </>
  );
}
