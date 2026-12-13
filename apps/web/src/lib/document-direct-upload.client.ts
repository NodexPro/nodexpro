import { apiJson } from '../api/client';
import {
  orgDocumentDirectUploadBegin,
  orgDocumentDirectUploadComplete,
  orgDocumentsUpload,
  orgDocumentVersions,
} from '../api/endpoints';
import { chooseDirectUploadBinaryStrategy, isDirectUploadUnavailable } from './document-direct-upload.pure';

export { isDirectUploadUnavailable };

function tusMetadata(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([key, value]) => `${key} ${btoa(unescape(encodeURIComponent(value)))}`)
    .join(',');
}

async function tusHeadOffset(location: string, token: string): Promise<number | null> {
  const head = await fetch(location, {
    method: 'HEAD',
    headers: {
      'Tus-Resumable': '1.0.0',
      'x-signature': token,
    },
  });
  if (!head.ok) return null;
  const offset = Number(head.headers.get('Upload-Offset'));
  return Number.isFinite(offset) && offset >= 0 ? offset : null;
}

async function tusPatchFromOffset(input: {
  file: File;
  location: string;
  token: string;
  chunkBytes: number;
  offset: number;
}): Promise<boolean> {
  let offset = input.offset;
  while (offset < input.file.size) {
    const chunk = input.file.slice(offset, offset + input.chunkBytes);
    const patch = await fetch(input.location, {
      method: 'PATCH',
      headers: {
        'Tus-Resumable': '1.0.0',
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
        'x-signature': input.token,
        'x-upsert': 'false',
      },
      body: chunk,
    });
    if (!patch.ok) {
      const resumed = await tusHeadOffset(input.location, input.token);
      if (resumed == null || resumed <= offset) return false;
      offset = resumed;
      continue;
    }
    const next = Number(patch.headers.get('Upload-Offset'));
    offset = Number.isFinite(next) && next > offset ? next : offset + chunk.size;
  }
  return true;
}

async function tusUploadToSignedEndpoint(input: {
  file: File;
  endpoint: string;
  token: string;
  bucket: string;
  objectName: string;
  chunkBytes: number;
}): Promise<{ started: boolean; completed: boolean; location: string | null }> {
  const create = await fetch(input.endpoint, {
    method: 'POST',
    headers: {
      'Tus-Resumable': '1.0.0',
      'Upload-Length': String(input.file.size),
      'Upload-Metadata': tusMetadata({
        bucketName: input.bucket,
        objectName: input.objectName,
        contentType: input.file.type || 'application/octet-stream',
      }),
      'x-signature': input.token,
      'x-upsert': 'false',
    },
  });
  if (!create.ok) return { started: false, completed: false, location: null };
  const location = create.headers.get('Location');
  if (!location) return { started: true, completed: false, location: null };
  const completed = await tusPatchFromOffset({
    file: input.file,
    location,
    token: input.token,
    chunkBytes: input.chunkBytes,
    offset: 0,
  });
  return { started: true, completed, location };
}

function putFileToSignedUploadUrlOnce(
  signedUrl: string,
  file: File,
  onProgress?: (ratio: number) => void,
): Promise<{ ok: boolean; status: number }> {
  if (!onProgress) {
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    return fetch(signedUrl, {
      method: 'PUT',
      body,
      headers: { 'x-upsert': 'false' },
    }).then((res) => ({ ok: res.ok, status: res.status }));
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', signedUrl);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded / event.total);
    };
    xhr.onload = () => resolve({ ok: xhr.status >= 200 && xhr.status < 300, status: xhr.status });
    xhr.onerror = () => reject(new Error('Direct upload failed'));
    xhr.onabort = () => reject(new Error('Direct upload failed'));
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    xhr.send(body);
  });
}

export async function putFileToSignedUploadUrl(
  signedUrl: string,
  file: File,
  onProgress?: (ratio: number) => void,
): Promise<void> {
  let delay = 400;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const res = await putFileToSignedUploadUrlOnce(signedUrl, file, attempt === 0 ? onProgress : undefined);
    if (res.ok) {
      onProgress?.(1);
      return;
    }
    lastError = new Error('Direct upload failed');
    if (attempt > 0 && (res.status === 400 || res.status === 409)) {
      onProgress?.(1);
      return;
    }
    if (res.status >= 400 && res.status < 500 && res.status !== 429) {
      throw lastError;
    }
    await new Promise((resolve) => setTimeout(resolve, delay));
    delay *= 2;
  }
  throw lastError ?? new Error('Direct upload failed');
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      resolve(dataUrl.includes(',') ? dataUrl.split(',')[1] : '');
    };
    reader.onerror = () => reject(new Error('Failed to read file'));
    reader.readAsDataURL(file);
  });
}

export async function uploadOrganizationDocumentFile(input: {
  orgId: string;
  file: File;
  documentId?: string | null;
}): Promise<{ document_id: string; card?: Record<string, unknown> }> {
  try {
    const session = await apiJson<{
      upload_session_id: string;
      signed_url: string;
      token?: string;
      storage_key: string;
      tus?: { endpoint: string; chunk_bytes: number; bucket: string; object_name: string };
    }>(orgDocumentDirectUploadBegin(input.orgId), {
      method: 'POST',
      body: JSON.stringify({
        file_name: input.file.name,
        mime_type: input.file.type || null,
        file_size: input.file.size,
        document_id: input.documentId ?? null,
      }),
    });
    let uploaded = false;
    let tusPostStarted = false;
    let tusLocation: string | null = null;
    if (session.tus && session.token) {
      const tus = await tusUploadToSignedEndpoint({
        file: input.file,
        endpoint: session.tus.endpoint,
        token: session.token,
        bucket: session.tus.bucket,
        objectName: session.tus.object_name,
        chunkBytes: session.tus.chunk_bytes,
      });
      tusPostStarted = tus.started;
      tusLocation = tus.location;
      uploaded = tus.completed;
    }
    const strategy = chooseDirectUploadBinaryStrategy({
      tusPostStarted,
      tusCompleted: uploaded,
      hasResumeLocation: Boolean(tusLocation),
      tokenExpired: false,
    });
    if (!uploaded && strategy === 'signed_put') {
      await putFileToSignedUploadUrl(session.signed_url, input.file);
      uploaded = true;
    } else if (!uploaded && strategy === 'tus_resume' && tusLocation && session.token) {
      uploaded = await tusPatchFromOffset({
        file: input.file,
        location: tusLocation,
        token: session.token,
        chunkBytes: session.tus?.chunk_bytes ?? 6 * 1024 * 1024,
        offset: (await tusHeadOffset(tusLocation, session.token)) ?? 0,
      });
    }
    if (!uploaded) throw new Error('Direct upload failed');
    const completed = await apiJson<{ document_id: string; card?: Record<string, unknown> }>(
      orgDocumentDirectUploadComplete(input.orgId),
      {
        method: 'POST',
        body: JSON.stringify({
          upload_session_id: session.upload_session_id,
          storage_key: session.storage_key,
        }),
      },
    );
    return { document_id: completed.document_id, card: completed.card };
  } catch (error) {
    if (!isDirectUploadUnavailable(error)) throw error;
    const file_base64 = await fileToBase64(input.file);
    if (input.documentId) {
      await apiJson(orgDocumentVersions(input.orgId, input.documentId), {
        method: 'POST',
        body: JSON.stringify({
          file_name: input.file.name,
          mime_type: input.file.type || null,
          file_size: input.file.size,
          file_base64,
        }),
      });
      return { document_id: input.documentId };
    }
    const result = await apiJson<{ document: { id: string } }>(orgDocumentsUpload(input.orgId), {
      method: 'POST',
      body: JSON.stringify({
        file_name: input.file.name,
        mime_type: input.file.type || null,
        file_size: input.file.size,
        file_base64,
      }),
    });
    return { document_id: result.document.id };
  }
}
