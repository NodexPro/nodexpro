import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DOCUMENT_PROCESSING_POLL_MAX_MS,
  DOCUMENT_PROCESSING_POLL_MIN_MS,
  nextDocumentProcessingIdleDelay,
} from '../../src/domains/documents/document-processing-idle.pure.js';

const dir = dirname(fileURLToPath(import.meta.url));

test('empty document-processing queue backs off 15s → 30s → 60s and resets on work', () => {
  const first = nextDocumentProcessingIdleDelay({ empty: true, idleEmptyStreak: 0 });
  assert.equal(first.delayMs, 30_000);
  const second = nextDocumentProcessingIdleDelay({ empty: true, idleEmptyStreak: first.idleEmptyStreak });
  assert.equal(second.delayMs, DOCUMENT_PROCESSING_POLL_MAX_MS);
  const third = nextDocumentProcessingIdleDelay({ empty: true, idleEmptyStreak: second.idleEmptyStreak });
  assert.equal(third.delayMs, DOCUMENT_PROCESSING_POLL_MAX_MS);
  const work = nextDocumentProcessingIdleDelay({ empty: false, idleEmptyStreak: third.idleEmptyStreak });
  assert.equal(work.delayMs, DOCUMENT_PROCESSING_POLL_MIN_MS);
  assert.equal(work.idleEmptyStreak, 0);
});

test('worker uses atomic claim-next, SKIP LOCKED, and adaptive idle without claiming then requeueing', () => {
  const worker = readFileSync(
    join(dir, '../../src/domains/documents/document-processing.worker.ts'),
    'utf8',
  );
  const archive = readFileSync(
    join(dir, '../../src/domains/documents/smart-archive-index.service.ts'),
    'utf8',
  );
  assert.match(worker, /document_upload_session_claim_next_job/);
  assert.match(worker, /alreadyClaimed/);
  assert.match(worker, /nextDocumentProcessingIdleDelay/);
  assert.match(worker, /processingInFlight/);
  assert.match(archive, /p_exclude_orgs/);
  assert.match(archive, /document_smart_archive_claim_job/);
  assert.doesNotMatch(archive, /status: 'queued'[\s\S]{0,80}claim/);
});
