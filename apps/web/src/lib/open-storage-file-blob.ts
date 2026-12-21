/**
 * Open or download a storage file without navigating the app tab.
 * Access is decided by the existing authenticated open endpoint; this only presents the bytes.
 */

import { blobTypeForPreview, safeDownloadFilename } from './open-storage-file-blob.pure';

const DOWNLOAD_BLOB_REVOKE_MS = 120_000;

export function isPreviewTabBlocked(tab: { closed: boolean } | null | undefined): boolean {
  return tab == null || tab.closed;
}

export function openBlankPreviewTab(): Window | null {
  const tab = window.open('about:blank', '_blank');
  if (tab) {
    try {
      tab.opener = null;
    } catch {
      /* ignore */
    }
  }
  return tab;
}

export function closePreviewTab(tab: Window | null | undefined): void {
  if (!tab || tab.closed) return;
  try {
    tab.close();
  } catch {
    /* ignore */
  }
}

export async function fetchSignedFileBlob(signedUrl: string, filename?: string): Promise<Blob> {
  const response = await fetch(signedUrl);
  if (!response.ok) {
    throw new Error('file_unavailable');
  }
  const blob = await response.blob();
  const type = blobTypeForPreview(blob.type, filename ?? '');
  if (blob.type === type) return blob;
  return new Blob([await blob.arrayBuffer()], { type });
}

function revokeLater(blobUrl: string, delayMs = DOWNLOAD_BLOB_REVOKE_MS): void {
  window.setTimeout(() => URL.revokeObjectURL(blobUrl), delayMs);
}

export function downloadBlobFile(blob: Blob, filename: string): void {
  filename = safeDownloadFilename(filename);
  const blobUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = blobUrl;
  link.download = filename;
  link.rel = 'noopener';
  link.style.position = 'fixed';
  link.style.left = '-9999px';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  revokeLater(blobUrl);
}

export function showBlobInPreviewTab(tab: Window, blob: Blob): void {
  const blobUrl = URL.createObjectURL(blob);
  tab.location.replace(blobUrl);
  const timer = window.setInterval(() => {
    if (tab.closed) {
      URL.revokeObjectURL(blobUrl);
      window.clearInterval(timer);
    }
  }, 1000);
}
