import { apiJson } from '../api/client';
import {
  orgDocumentDirectUploadBegin,
  orgDocumentDirectUploadComplete,
  orgDocumentsUpload,
  orgDocumentVersions,
} from '../api/endpoints';
import { isDirectUploadUnavailable } from './document-direct-upload.pure';

export { isDirectUploadUnavailable };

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
      storage_key: string;
    }>(orgDocumentDirectUploadBegin(input.orgId), {
      method: 'POST',
      body: JSON.stringify({
        file_name: input.file.name,
        mime_type: input.file.type || null,
        file_size: input.file.size,
        document_id: input.documentId ?? null,
      }),
    });
    await putFileToSignedUploadUrl(session.signed_url, input.file);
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
