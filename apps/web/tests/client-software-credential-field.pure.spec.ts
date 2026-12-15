import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  classifyCredentialInputEvent,
  clientSoftwareCredentialAutoComplete,
  clientSoftwareCredentialInputName,
  clientSoftwareSecretClearKey,
  isWebkitAutofillAnimationName,
  sanitizeClientSoftwareUsernameForSave,
  shouldAcceptCredentialDraft,
  shouldMountSoftwareCredentialInput,
} from '../src/lib/client-software-credential-field.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));
const accountingSrc = readFileSync(join(dir, '../src/components/ClientAccountingSettingsTab.tsx'), 'utf8');
const credentialSrc = readFileSync(
  join(dir, '../src/components/client-operations/ClientSoftwareCredentialField.tsx'),
  'utf8',
);
const accountingCss = readFileSync(join(dir, '../src/styles/nx-workspace-accounting-tab.css'), 'utf8');
const heI18n = readFileSync(join(dir, '../src/i18n/he.json'), 'utf8');

test('typed usernames are saved even when they match the office login email', () => {
  assert.equal(sanitizeClientSoftwareUsernameForSave('  Owner@Office.com  '), 'Owner@Office.com');
  assert.equal(sanitizeClientSoftwareUsernameForSave(''), null);
  assert.equal(sanitizeClientSoftwareUsernameForSave('client.software.user'), 'client.software.user');
});

test('browser autofill without a user gesture is rejected; key/paste input is accepted', () => {
  assert.equal(
    classifyCredentialInputEvent({
      inputType: '',
      hadRecentExplicitGesture: false,
      webkitAutofillAnimation: false,
    }),
    'autofill',
  );
  assert.equal(
    classifyCredentialInputEvent({
      inputType: 'insertReplacementText',
      hadRecentExplicitGesture: false,
      webkitAutofillAnimation: false,
    }),
    'autofill',
  );
  assert.equal(
    classifyCredentialInputEvent({
      inputType: 'insertText',
      hadRecentExplicitGesture: true,
      webkitAutofillAnimation: false,
    }),
    'explicit',
  );
  assert.equal(
    classifyCredentialInputEvent({
      inputType: 'insertFromPaste',
      hadRecentExplicitGesture: true,
      webkitAutofillAnimation: false,
    }),
    'explicit',
  );
  assert.equal(
    classifyCredentialInputEvent({
      inputType: '',
      hadRecentExplicitGesture: false,
      webkitAutofillAnimation: true,
    }),
    'autofill',
  );
  assert.equal(shouldAcceptCredentialDraft('explicit'), true);
  assert.equal(shouldAcceptCredentialDraft('autofill'), false);
  assert.equal(isWebkitAutofillAnimationName('nx-co-autofill-start'), true);
});

test('credential editors stay unmounted until the accountant explicitly opens them', () => {
  assert.equal(shouldMountSoftwareCredentialInput(false), false);
  assert.equal(shouldMountSoftwareCredentialInput(true), true);
  assert.equal(clientSoftwareSecretClearKey('expense_software_password'), 'expense_software_password_clear');
  assert.match(credentialSrc, /nx-co-software-credential-display/);
  assert.match(credentialSrc, /shouldMountSoftwareCredentialInput\(editing\)/);
  assert.match(credentialSrc, /shouldMountSoftwareCredentialInput\(replaceOpen\)/);
  assert.match(credentialSrc, /onClear/);
  assert.doesNotMatch(credentialSrc, /!props\.secretSaved && !shown/);
});

test('credential inputs use unique names and never autocomplete current-password on the business field', () => {
  assert.equal(
    clientSoftwareCredentialInputName({ clientId: 'c1', fieldKey: 'income_user_code' }),
    'nx-co-sw-c1-income_user_code',
  );
  assert.equal(clientSoftwareCredentialAutoComplete('username'), 'off');
  assert.equal(clientSoftwareCredentialAutoComplete('secret'), 'new-password');
  assert.match(credentialSrc, /data-lpignore="true"/);
  assert.match(credentialSrc, /ClientSoftwareCredentialAutofillTrap/);
  assert.match(credentialSrc, /classifyCredentialInputEvent/);
  assert.match(credentialSrc, /hadRecentExplicitGesture/);
  assert.doesNotMatch(credentialSrc, /type="password"[\s\S]{0,80}fieldKey/);
  assert.doesNotMatch(credentialSrc, /isNodexProLoginIdentityLeak/);
  assert.doesNotMatch(credentialSrc, /loginIdentities/);
  assert.match(accountingSrc, /sanitizeClientSoftwareUsernameForSave\(/);
  assert.doesNotMatch(accountingSrc, /loginIdentities/);
  assert.match(accountingSrc, /isClientSoftwareSecretKey\(key\) && !String\(payload\[key\]/);
  assert.match(accountingSrc, /ClientSoftwareCredentialAutofillTrap/);
});

test('password reveal uses an SVG eye icon inside the password group, not an emoji', () => {
  assert.match(credentialSrc, /function PasswordEyeIcon/);
  assert.match(credentialSrc, /nx-co-software-secret__infield/);
  assert.match(credentialSrc, /nx-co-software-secret__icon-btn/);
  assert.doesNotMatch(credentialSrc, /👁|🙈/);
});

test('UX-02.2 successful copy swaps the 28px icon for a green check for 2s; no plaque', () => {
  assert.match(credentialSrc, /function PasswordCopiedCheckIcon/);
  assert.match(credentialSrc, /clientOperations\.accounting\.passwordCopied/);
  assert.match(credentialSrc, /nx-co-software-secret__icon-btn--copied/);
  assert.match(credentialSrc, /aria-live="polite"/);
  assert.match(heI18n, /"passwordCopied": "הסיסמה הועתקה"/);
  assert.match(credentialSrc, /2000/);
  assert.match(credentialSrc, /ok !== true/);
  assert.match(accountingCss, /width: 28px/);
  assert.match(accountingCss, /height: 28px/);
  assert.doesNotMatch(credentialSrc, /nx-co-software-secret__copied-tip/);
  assert.doesNotMatch(accountingCss, /\.nx-co-software-secret__copied-tip/);
  assert.doesNotMatch(credentialSrc, /console\.(log|debug|info|warn)/);
  assert.doesNotMatch(accountingSrc, /writeText\(value\).*\n.*toast/s);
});
