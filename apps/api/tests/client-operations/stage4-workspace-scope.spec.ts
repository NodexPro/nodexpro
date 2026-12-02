/**
 * Stage 4 — Owner workspace scopes (MY / OFFICE / STAFF) without impersonation.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMyWorkspaceOption,
  buildOfficeWorkspaceOption,
  buildStaffWorkspaceOption,
  canInspectOrganizationWorkspaces,
  defaultWorkspaceScopeKind,
  normalizeRequestedWorkspaceScopeKind,
  roleIsSelectableWorkspaceSubject,
  workspaceProjectionAccessScopeKey,
} from '../../src/domains/client-operations/client-operations-workspace.pure.js';
import { roleHasOfficeClientAccess } from '../../src/domains/client-operations/organization-client-access.pure.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcRoot = join(__dirname, '../../src');

function readSrc(...parts: string[]): string {
  return readFileSync(join(srcRoot, ...parts), 'utf8');
}

test('A/B — Owner and Admin default workspace is OFFICE', () => {
  assert.equal(defaultWorkspaceScopeKind('owner'), 'OFFICE');
  assert.equal(defaultWorkspaceScopeKind('admin'), 'OFFICE');
  assert.equal(canInspectOrganizationWorkspaces('owner'), true);
  assert.equal(canInspectOrganizationWorkspaces('admin'), true);
  // RBAC decision: reuse Stage 3 office-access roles (owner+admin), not a new permission string.
  assert.equal(roleHasOfficeClientAccess('owner'), true);
  assert.equal(roleHasOfficeClientAccess('admin'), true);
});

test('C/D — Staff and Viewer default workspace is MY (fail-closed)', () => {
  assert.equal(defaultWorkspaceScopeKind('staff'), 'MY');
  assert.equal(defaultWorkspaceScopeKind('viewer'), 'MY');
  assert.equal(canInspectOrganizationWorkspaces('staff'), false);
  assert.equal(canInspectOrganizationWorkspaces('viewer'), false);
});

test('normalizeRequestedWorkspaceScopeKind accepts office/my/staff only', () => {
  assert.equal(normalizeRequestedWorkspaceScopeKind('office'), 'OFFICE');
  assert.equal(normalizeRequestedWorkspaceScopeKind('MY'), 'MY');
  assert.equal(normalizeRequestedWorkspaceScopeKind('staff'), 'STAFF');
  assert.equal(normalizeRequestedWorkspaceScopeKind('STAFF:anna'), null);
  assert.equal(normalizeRequestedWorkspaceScopeKind(''), null);
});

test('O — revoked / viewer not selectable as STAFF subject role', () => {
  assert.equal(roleIsSelectableWorkspaceSubject('staff'), true);
  assert.equal(roleIsSelectableWorkspaceSubject('admin'), true);
  assert.equal(roleIsSelectableWorkspaceSubject('owner'), false);
  assert.equal(roleIsSelectableWorkspaceSubject('viewer'), false);
  assert.equal(roleIsSelectableWorkspaceSubject('revoked'), false);
});

test('Hebrew labels for OFFICE / MY; staff uses display name', () => {
  assert.equal(buildOfficeWorkspaceOption().label_he, 'כל המשרד');
  assert.equal(buildMyWorkspaceOption().label_he, 'הלקוחות שלי');
  assert.equal(
    buildStaffWorkspaceOption({ userId: 'u-a', displayName: 'Anna', roleCode: 'staff' }).label_he,
    'Anna',
  );
});

test('V/W — workspace projection keys isolate OFFICE vs Owner-MY vs Anna vs Dana', () => {
  const office = workspaceProjectionAccessScopeKey({ scopeKind: 'OFFICE', workspaceSubjectUserId: null });
  const ownerMy = workspaceProjectionAccessScopeKey({
    scopeKind: 'MY',
    workspaceSubjectUserId: 'marina',
  });
  const anna = workspaceProjectionAccessScopeKey({
    scopeKind: 'STAFF',
    workspaceSubjectUserId: 'anna',
  });
  const dana = workspaceProjectionAccessScopeKey({
    scopeKind: 'STAFF',
    workspaceSubjectUserId: 'dana',
  });
  assert.equal(office.includes('OFFICE'), true);
  assert.notEqual(office, ownerMy);
  assert.notEqual(anna, dana);
  assert.notEqual(office, anna);
  const service = readSrc('domains/client-operations/client-operations.service.ts');
  assert.doesNotMatch(service, /getOrBuild|materializationCache/);
});

test('Stage4 source contracts — resolver, aggregate, routes, no impersonation, audit actor', () => {
  const pure = readSrc('domains/client-operations/client-operations-workspace.pure.ts');
  assert.match(pure, /canInspectOrganizationWorkspaces/);
  assert.match(pure, /defaultWorkspaceScopeKind/);
  assert.match(pure, /workspaceProjectionAccessScopeKey/);

  const workspaceSvc = readSrc('domains/client-operations/client-operations-workspace.service.ts');
  assert.match(workspaceSvc, /resolveClientOperationsWorkspaceScope/);
  assert.match(workspaceSvc, /WORKSPACE_SCOPE_FORBIDDEN/);
  assert.match(workspaceSvc, /WORKSPACE_SUBJECT_FORBIDDEN/);
  assert.match(workspaceSvc, /organization_memberships/);
  assert.match(workspaceSvc, /workspaceAggregateContract/);
  assert.match(workspaceSvc, /viewer_user_id/);
  assert.match(workspaceSvc, /workspace_subject_user_id/);
  // No impersonation: never mutate auth / session user.
  assert.doesNotMatch(workspaceSvc, /impersonat/i);
  assert.doesNotMatch(workspaceSvc, /ctx\.user\s*=/);

  const service = readSrc('domains/client-operations/client-operations.service.ts');
  assert.match(service, /resolveClientOperationsWorkspaceScopeFromContext/);
  assert.match(service, /workspaceAggregateContract/);
  assert.match(service, /accessScope: materializationAccess/);
  assert.match(service, /actorUserId: ctx\.user\.id/);

  const routes = readSrc('domains/client-operations/client-operations.routes.ts');
  assert.match(routes, /workspace_scope/);
  assert.match(routes, /workspace_subject_user_id/);

  const presentation = readSrc('domains/client-operations/client-operations-registry-presentation.pure.ts');
  assert.match(presentation, /workspace_scope/);
  assert.match(presentation, /workspace_subject_user_id/);
});

test('Stage4 live DB A–AB', async (t) => {
  const configured = Boolean(
    process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  );
  if (!configured) {
    t.skip('SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured');
    return;
  }
  t.skip('Live A–AB reserved for applied DB environment');
});
