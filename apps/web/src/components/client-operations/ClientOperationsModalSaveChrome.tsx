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
      {saved ? (
        <div className="nx-co-save-success" role="status" aria-live="polite">
          <span className="nx-co-save-success__check" aria-hidden="true">
            ✓
          </span>
          <span>{savedLabel}</span>
        </div>
      ) : null}
      <div className="nx-modal-footer nx-tax-nested-modal-footer">
        <button
          type="button"
          className="nx-btn nx-btn-primary nx-btn-taxes-compact"
          onClick={onSave}
          disabled={disabled || saving || saved}
          aria-busy={saving}
        >
          {saving ? savingLabel : saved ? savedLabel : saveLabel}
        </button>
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
          onClick={onCancel}
          disabled={saving || saved}
        >
          {cancelLabel}
        </button>
      </div>
    </>
  );
}
