import 'dotenv/config';
import { config } from './config.js';
import { processDocumentUploadJobs, startDocumentProcessingWorker } from './domains/documents/document-processing.worker.js';
import { processClientSecureIntakeScanJobs } from './domains/client-operations/client-secure-document-intake.scan-worker.js';
import { expireStaleDocumentUploadSessions } from './domains/documents/document-direct-upload.service.js';

if (config.documentProcessingWorkerMode !== 'standalone') {
  console.error('[document-worker] Set DOCUMENT_PROCESSING_WORKER_MODE=standalone');
  process.exit(1);
}

startDocumentProcessingWorker('standalone');
void processDocumentUploadJobs().catch(() => undefined);
void processClientSecureIntakeScanJobs().catch(() => undefined);
setInterval(() => {
  void expireStaleDocumentUploadSessions().catch(() => undefined);
}, 60_000).unref?.();
console.info(JSON.stringify({ event: 'document-worker.boot' }));
