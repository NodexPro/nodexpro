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
  onCopy: (value: string) => Promise<boolean> | boolean;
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

function PasswordEyeIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M12 5c-5 0-9.27 3.11-11 7 1.73 3.89 6 7 11 7s9.27-3.11 11-7c-1.73-3.89-6-7-11-7zm0 12a5 5 0 1 1 0-10 5 5 0 0 1 0 10zm0-2.5A2.5 2.5 0 1 0 12 9a2.5 2.5 0 0 0 0 5z"
      />
    </svg>
  );
}

function PasswordEyeOffIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M3.27 2 2 3.27 6.11 7.4C4.29 8.57 2.9 10.14 2 12c1.73 3.89 6 7 11 7 1.55 0 3.03-.3 4.38-.84L20.73 22 22 20.73 3.27 2zM12 17c-2.76 0-5-2.24-5-5 0-.77.18-1.5.49-2.14l1.57 1.57A2.5 2.5 0 0 0 12 14.5c.31 0 .61-.06.89-.16l1.57 1.57c-.64.31-1.37.49-2.14.49zm9-5c-.53 1.17-1.4 2.23-2.5 3.11l-1.5-1.5c.64-.5 1.17-1.1 1.57-1.77-1.27-2.04-3.37-3.5-5.57-3.82L11.11 6.1C11.4 6.04 11.7 6 12 6c5 0 9.27 3.11 11 7z"
      />
    </svg>
  );
}

function PasswordCopyIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M16 1H4c-1.1 0-2 .9-2 2v12h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"
      />
    </svg>
  );
}

function PasswordCopiedCheckIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false">
      <path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z" />
    </svg>
  );
}

function SecretField(props: SecretProps) {
  const { t } = useI18n();
  const inputRef = useRef<HTMLInputElement>(null);
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { markExplicit, hadRecentExplicitGesture } = useExplicitCredentialGesture();
  const shown = Boolean(props.revealedValue);
  const display = shown ? props.revealedValue ?? '' : props.draftValue;
  const canCopy = Boolean(display || (shown && props.revealedValue));
  const mountInput = shouldMountSoftwareCredentialInput(replaceOpen);

  useLayoutEffect(() => {
    return () => {
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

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
        <div className="nx-co-software-secret__infield">
          <button
            type="button"
            className="nx-co-software-secret__icon-btn"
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
            {shown ? <PasswordEyeOffIcon /> : <PasswordEyeIcon />}
          </button>
          <button
            type="button"
            className={`nx-co-software-secret__icon-btn${copied ? ' nx-co-software-secret__icon-btn--copied' : ''}`}
            disabled={props.disabled || !canCopy}
            title={copied ? t('clientOperations.accounting.passwordCopied') : t('clientOperations.accounting.copyPassword')}
            aria-label={copied ? t('clientOperations.accounting.passwordCopied') : t('clientOperations.accounting.copyPassword')}
            onClick={() => {
              const value = display;
              if (!value) return;
              void Promise.resolve(props.onCopy(value)).then((ok) => {
                if (ok !== true) return;
                setCopied(true);
                if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
                copiedTimerRef.current = setTimeout(() => {
                  setCopied(false);
                  copiedTimerRef.current = null;
                }, 2000);
              });
            }}
          >
            {copied ? <PasswordCopiedCheckIcon /> : <PasswordCopyIcon />}
          </button>
        </div>
      </div>
      {copied ? (
        <span className="nx-co-software-secret__copied-tip" role="status" aria-live="polite">
          {t('clientOperations.accounting.passwordCopied')}
        </span>
      ) : null}
      <div className="nx-co-software-secret__actions">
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
