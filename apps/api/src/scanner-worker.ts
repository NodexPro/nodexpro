/**
 * Dedicated nx_document_scanner process for the VPS.
 * Refuses admin database keys and JWT secrets in the process environment.
 */
import { readScannerRuntimeEnv, startScannerRuntimeLoop } from './domains/client-operations/client-secure-scanner-runtime.js';

const env = readScannerRuntimeEnv(process.env);
if (!env) {
  console.error('[nx-document-scanner] SCANNER_API_BASE_URL (https) and SCANNER_WORKER_TOKEN are required');
  process.exit(1);
}
if (String(process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim()) {
  console.error('[nx-document-scanner] SUPABASE_SERVICE_ROLE_KEY must not be present on the scanner VPS');
  process.exit(1);
}
if (String(process.env.SUPABASE_DB_PASSWORD ?? process.env.POSTGRES_PASSWORD ?? '').trim()) {
  console.error('[nx-document-scanner] postgres credentials must not be present on the scanner VPS');
  process.exit(1);
}

startScannerRuntimeLoop(env);
console.info(JSON.stringify({ event: 'nx-document-scanner.boot', identity: 'nx_document_scanner' }));
