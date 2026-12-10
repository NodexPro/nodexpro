import assert from 'node:assert/strict';
import test from 'node:test';
import { isPreviewTabBlocked } from '../src/lib/open-storage-file-blob.ts';

test('preview is blocked when the popup handle is missing or closed', () => {
  assert.equal(isPreviewTabBlocked(null), true);
  assert.equal(isPreviewTabBlocked(undefined), true);
  assert.equal(isPreviewTabBlocked({ closed: true }), true);
  assert.equal(isPreviewTabBlocked({ closed: false }), false);
});
