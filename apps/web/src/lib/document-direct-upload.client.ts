import { apiJson } from '../api/client';
import {
  orgDocumentDirectUploadBegin,
  orgDocumentDirectUploadComplete,
  orgDocumentsUpload,
  orgDocumentVersions,
} from '../api/endpoints';
import { isDirectUploadUnavailable } from './document-direct-upload.pure';

export { isDirectUploadUnavailable };

function tusMetadata(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([key, value]) => `${key} ${btoa(unescape(encodeURIComponent(value)))}`)
    .join(',');
}

async function tusUploadToSignedEndpoint(input: {
  file: File;
  endpoint: string;
  token: string;
  bucket: string;
  objectName: string;
  chunkBytes: number;
}): Promise<boolean> {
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
  if (!create.ok) return false;
  const location = create.headers.get('Location');
  if (!location) return false;
  let offset = 0;
  while (offset < input.file.size) {
    const chunk = input.file.slice(offset, offset + input.chunkBytes);
    const patch = await fetch(location, {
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
    if (!patch.ok) return false;
    const next = Number(patch.headers.get('Upload-Offset'));
    offset = Number.isFinite(next) && next > offset ? next : offset + chunk.size;
  }
  return true;
}

export async function putFileToSignedUploadUrl(signedUrl: string, file: File): Promise<void> {
  let delay = 400;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const body = new FormData();
    body.append('cacheControl', '3600');
    body.append('', file);
    const res = await fetch(signedUrl, {
      method: 'PUT',
      body,
      headers: { 'x-upsert': 'false' },
    });
    if (res.ok) return;
    lastError = new Error('Direct upload failed');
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
    if (session.tus && session.token) {
      uploaded = await tusUploadToSignedEndpoint({
        file: input.file,
        endpoint: session.tus.endpoint,
        token: session.token,
        bucket: session.tus.bucket,
        objectName: session.tus.object_name,
        chunkBytes: session.tus.chunk_bytes,
      });
    }
    if (!uploaded) await putFileToSignedUploadUrl(session.signed_url, input.file);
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
