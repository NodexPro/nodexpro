export function isDirectUploadUnavailable(error: unknown): boolean {
  const rec = error as { code?: string; status?: number };
  return (
    rec.code === 'DIRECT_UPLOAD_UNAVAILABLE' ||
    rec.code === 'DIRECT_UPLOAD_DISABLED' ||
    rec.code === 'DIRECT_UPLOAD_SCANNER_NOT_READY' ||
    rec.code === 'DB_SCHEMA_DRIFT' ||
    rec.status === 404
  );
}

export type DirectUploadBinaryStrategy = 'tus_resume' | 'signed_put' | 'complete' | 'fail';

export function chooseDirectUploadBinaryStrategy(input: {
  tusPostStarted: boolean;
  tusCompleted: boolean;
  hasResumeLocation: boolean;
  tokenExpired: boolean;
}): DirectUploadBinaryStrategy {
  if (input.tusCompleted) return 'complete';
  if (input.tokenExpired) return 'fail';
  if (input.tusPostStarted || input.hasResumeLocation) return 'tus_resume';
  return 'signed_put';
}
