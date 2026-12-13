import { apiFetch } from './apiFetch';

/**
 * Puts a file in storage and hands back what to record against it.
 *
 * Two steps, both necessary. The server issues a signed URL good for one
 * upload to one path, because a browser choosing its own object path is a
 * browser that can write into somebody else's folder. The browser then PUTs
 * the bytes straight to storage, so a 25MB contract never passes through an
 * API route with a 4MB body limit.
 */
export interface UploadedFile {
  url: string;
  name: string;
  size: number;
  contentType: string;
}

export async function uploadFile(kind: string, file: File): Promise<UploadedFile> {
  const started = await apiFetch('/api/uploads', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      kind,
      fileName: file.name,
      contentType: file.type || 'application/octet-stream',
      size: file.size
    })
  });

  const ticket = await started.json().catch(() => ({}));
  if (!started.ok) {
    throw new Error(ticket?.error || 'That file could not be uploaded.');
  }

  const put = await fetch(ticket.signedUrl, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream' },
    body: file
  });

  if (!put.ok) {
    throw new Error(`The upload did not finish (${put.status}). Try again.`);
  }

  return {
    url: ticket.storedUrl,
    name: file.name,
    size: file.size,
    contentType: file.type || 'application/octet-stream'
  };
}

/** What the file pickers in this app accept for a signed contract. */
export const CONTRACT_FILE_TYPES =
  '.pdf,.doc,.docx,.png,.jpg,.jpeg,application/pdf,application/msword,image/png,image/jpeg,'
  + 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

/** A size in the words a person uses. */
export function fileSizeLabel(bytes?: number | null): string {
  const size = Number(bytes);
  if (!Number.isFinite(size) || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.round(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}
