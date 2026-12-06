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
