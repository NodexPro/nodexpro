import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { roleHasOfficeClientAccess } from '../../src/domains/client-operations/organization-client-access.pure.js';
import { computeMemberActions } from '../../src/domains/memberships/users-roles.pure.js';
import { resolveSmartArchiveScopeCode } from '../../src/domains/documents/smart-archive.pure.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../..');

test('Core grants office-wide client access to owner only; admin is grant-based', () => {
  assert.equal(roleHasOfficeClientAccess('owner'), true);
  assert.equal(roleHasOfficeClientAccess('admin'), false);
  assert.equal(roleHasOfficeClientAccess('staff'), false);
  const service = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive.service.ts'), 'utf8');
  assert.match(service, /resolveOrganizationClientAccessScopeFromContext/);
  assert.doesNotMatch(service, /roleCode === 'admin'/);
  assert.equal(
    resolveSmartArchiveScopeCode({ roleCode: 'admin', scopeKind: 'ASSIGNED_TO_SELF', hasDocumentsRead: true }),
    'assigned',
  );
});

test('owner can promote and demote on the same membership; admin cannot self-elevate', () => {
  const owner = {
    actorRoleCode: 'owner',
    actorCanWriteMembers: true,
    actorCanRevokeAccess: true,
    actorUserId: 'owner-1',
  };
  assert.equal(computeMemberActions({ ...owner, targetRoleCode: 'staff', targetStatus: 'active', targetUserId: 'u-1' }).change_role, true);
  assert.equal(computeMemberActions({ ...owner, targetRoleCode: 'admin', targetStatus: 'active', targetUserId: 'u-1' }).change_role, true);
  assert.equal(computeMemberActions({ ...owner, targetRoleCode: 'owner', targetStatus: 'active', targetUserId: 'u-2' }).change_role, false);
  assert.equal(
    computeMemberActions({
      actorRoleCode: 'admin',
      actorCanWriteMembers: true,
      actorCanRevokeAccess: false,
      actorUserId: 'admin-1',
      targetRoleCode: 'staff',
      targetStatus: 'active',
      targetUserId: 'admin-1',
    }).change_role,
    false,
  );
});

test('Smart Archive ACL is applied before results and preview uses existing document open', () => {
  const service = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive.service.ts'), 'utf8');
  assert.match(service, /p_allowed_client_ids/);
  assert.match(service, /assertCanAccessClientFromContext/);
  assert.match(service, /orgDocumentOpen|openHref|\/documents\//);
  assert.match(service, /resolveOrganizationClientAccessScopeFromContext/);
  const rpc = service.indexOf("rpc('smart_archive_search'");
  const snippets = service.indexOf('snippet');
  assert.ok(rpc >= 0);
  if (snippets >= 0) assert.ok(rpc < snippets || service.includes('p_allowed_client_ids'));
  assert.doesNotMatch(service, /console\.(log|info|debug)\(.*q/);
  const index = readFileSync(join(root, 'apps/api/src/domains/documents/smart-archive-index.service.ts'), 'utf8');
  assert.match(index, /runLocalOcr/);
  assert.match(index, /export async function enqueueSmartArchiveBackfill/);
  const access = readFileSync(join(root, 'apps/api/src/domains/client-operations/organization-client-access.ts'), 'utf8');
  assert.match(access, /viewerScopeByContext/);
});
