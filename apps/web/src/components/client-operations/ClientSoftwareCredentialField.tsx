import { useLayoutEffect, useRef, useState, type AnimationEvent, type CSSProperties, type FormEvent } from 'react';
import { useI18n } from '../../i18n/I18nProvider';
import {
  classifyCredentialInputEvent,
  clientSoftwareCredentialAutoComplete,
  clientSoftwareCredentialInputName,
  isWebkitAutofillAnimationName,
  shouldAcceptCredentialDraft,
  shouldMountSoftwareCredentialInput,
} from '../../lib/client-software-credential-field.pure';

const inputStyle: CSSProperties = {
  border: 'none',
  background: 'transparent',
  width: '100%',
  outline: 'none',
  font: 'inherit',
};

const displayStyle: CSSProperties = {
  ...inputStyle,
  textAlign: 'inherit',
  minHeight: 20,
  cursor: 'text',
  display: 'block',
};

type UsernameProps = {
  kind: 'username';
  clientId: string;
  fieldKey: string;
  value: string;
  disabled: boolean;
  maxLength?: number;
  onValue: (next: string) => void;
};

type SecretProps = {
  kind: 'secret';
  clientId: string;
  fieldKey: string;
  draftValue: string;
  secretSaved: boolean;
  disabled: boolean;
  maxLength?: number;
  revealedValue: string | null;
  revealBusy: boolean;
  onDraft: (next: string) => void;
  onReveal: () => void;
  onHideReveal: () => void;
  onCopy: (value: string) => void;
  onClear: () => void;
};

export function ClientSoftwareCredentialField(props: UsernameProps | SecretProps) {
  if (props.kind === 'username') return <UsernameField {...props} />;
  return <SecretField {...props} />;
}

function useExplicitCredentialGesture() {
  const explicitUntilRef = useRef(0);
  const markExplicit = () => {
    explicitUntilRef.current = Date.now() + 1500;
  };
  const hadRecentExplicitGesture = () => Date.now() <= explicitUntilRef.current;
  return { markExplicit, hadRecentExplicitGesture };
}

function acceptCredentialDomEvent(
  e: FormEvent<HTMLInputElement> | AnimationEvent<HTMLInputElement>,
  hadRecentExplicitGesture: () => boolean,
): boolean {
  const native = e.nativeEvent as InputEvent & { animationName?: string };
  const origin = classifyCredentialInputEvent({
    inputType: typeof native.inputType === 'string' ? native.inputType : '',
    hadRecentExplicitGesture: hadRecentExplicitGesture(),
    webkitAutofillAnimation: isWebkitAutofillAnimationName(native.animationName),
  });
  return shouldAcceptCredentialDraft(origin);
}

function UsernameField(props: UsernameProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [editing, setEditing] = useState(false);
  const { markExplicit, hadRecentExplicitGesture } = useExplicitCredentialGesture();

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (el.value !== props.value && !hadRecentExplicitGesture()) {
      el.value = props.value;
    }
  });

  if (!shouldMountSoftwareCredentialInput(editing)) {
    return (
      <button
        type="button"
        className="nx-co-software-credential-display"
        disabled={props.disabled}
        onClick={() => {
          if (props.disabled) return;
          setEditing(true);
        }}
        style={displayStyle}
      >
        {props.value}
      </button>
    );
  }

  return (
    <input
      ref={inputRef}
      className="nx-co-software-credential-input"
      type="text"
      name={clientSoftwareCredentialInputName({ clientId: props.clientId, fieldKey: props.fieldKey })}
      autoComplete={clientSoftwareCredentialAutoComplete('username')}
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      data-lpignore="true"
      data-1p-ignore="true"
      data-bwignore="true"
      data-form-type="other"
      autoFocus
      value={props.value}
      disabled={props.disabled}
      maxLength={props.maxLength}
      onKeyDown={markExplicit}
      onPaste={markExplicit}
      onCut={markExplicit}
      onBeforeInput={markExplicit}
      onAnimationStart={(e) => {
        if (!isWebkitAutofillAnimationName(e.animationName)) return;
        const el = inputRef.current;
        if (el) el.value = props.value;
      }}
      onChange={(e) => {
        if (!acceptCredentialDomEvent(e, hadRecentExplicitGesture)) {
          e.target.value = props.value;
          return;
        }
        props.onValue(e.target.value);
      }}
      style={inputStyle}
    />
  );
}

function SecretField(props: SecretProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const { markExplicit, hadRecentExplicitGesture } = useExplicitCredentialGesture();
  const shown = Boolean(props.revealedValue);
  const display = shown ? props.revealedValue ?? '' : props.draftValue;
  const canCopy = Boolean(display || (shown && props.revealedValue));
  const mountInput = shouldMountSoftwareCredentialInput(replaceOpen);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (el.value !== props.draftValue && !hadRecentExplicitGesture()) {
      el.value = props.draftValue;
    }
  });

  return (
    <div className="nx-co-software-secret">
      <div className="client-field-box nx-co-software-secret__value">
        {mountInput ? (
          <input
            ref={inputRef}
            className="nx-co-software-credential-input"
            type="text"
            name={clientSoftwareCredentialInputName({ clientId: props.clientId, fieldKey: props.fieldKey })}
            autoComplete={clientSoftwareCredentialAutoComplete('secret')}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            data-lpignore="true"
            data-1p-ignore="true"
            data-bwignore="true"
            data-form-type="other"
            autoFocus
            value={props.draftValue}
            disabled={props.disabled}
            maxLength={props.maxLength}
            placeholder={t('clientOperations.accounting.enterSoftwarePassword')}
            onKeyDown={markExplicit}
            onPaste={markExplicit}
            onCut={markExplicit}
            onBeforeInput={markExplicit}
            onAnimationStart={(e) => {
              if (!isWebkitAutofillAnimationName(e.animationName)) return;
              const el = inputRef.current;
              if (el) el.value = props.draftValue;
            }}
            onChange={(e) => {
              if (!acceptCredentialDomEvent(e, hadRecentExplicitGesture)) {
                e.target.value = props.draftValue;
                return;
              }
              props.onDraft(e.target.value);
            }}
            style={{ ...inputStyle, WebkitTextSecurity: 'disc' } as CSSProperties}
          />
        ) : (
          <span className="nx-co-software-secret-status">
            {shown
              ? display
              : props.secretSaved
                ? t('clientOperations.accounting.passwordSaved')
                : ''}
          </span>
        )}
      </div>
      <div className="nx-co-software-secret__actions">
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
          disabled={props.disabled || props.revealBusy || (!props.secretSaved && !props.draftValue)}
          title={shown ? t('clientOperations.accounting.hidePassword') : t('clientOperations.accounting.showPassword')}
          aria-label={shown ? t('clientOperations.accounting.hidePassword') : t('clientOperations.accounting.showPassword')}
          onClick={() => {
            if (shown) {
              props.onHideReveal();
              return;
            }
            if (props.draftValue) {
              props.onHideReveal();
              return;
            }
            props.onReveal();
          }}
        >
          {shown ? '🙈' : '👁'}
        </button>
        <button
          type="button"
          className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
          disabled={props.disabled || !canCopy}
          title={t('clientOperations.accounting.copyPassword')}
          aria-label={t('clientOperations.accounting.copyPassword')}
          onClick={() => {
            const value = display;
            if (!value) return;
            props.onCopy(value);
          }}
        >
          {t('clientOperations.copy')}
        </button>
        {!replaceOpen ? (
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
            disabled={props.disabled}
            onClick={() => {
              setReplaceOpen(true);
              props.onHideReveal();
              props.onDraft('');
            }}
          >
            {t('clientOperations.accounting.setSoftwarePassword')}
          </button>
        ) : null}
        {props.secretSaved && !replaceOpen ? (
          <button
            type="button"
            className="nx-btn nx-btn-secondary nx-btn-taxes-compact"
            disabled={props.disabled}
            onClick={() => {
              setReplaceOpen(false);
              props.onHideReveal();
              props.onDraft('');
              props.onClear();
            }}
          >
            {t('clientOperations.accounting.clearSoftwarePassword')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function ClientSoftwareCredentialAutofillTrap() {
  return (
    <div
      aria-hidden="true"
      style={{ position: 'absolute', left: -10000, top: 'auto', width: 1, height: 1, overflow: 'hidden' }}
    >
      <input type="text" name="username" autoComplete="username" tabIndex={-1} readOnly value="" />
      <input type="password" name="password" autoComplete="current-password" tabIndex={-1} readOnly value="" />
    </div>
  );
}
