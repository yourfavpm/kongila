import { apiFetch } from './apiFetch';

/**
 * Files from this app's own API, fetched with the operator's sign-in.
 *
 * A plain link or an iframe pointed at /api/... is requested by the browser
 * on its own, without the access token apiFetch attaches, so the route
 * answers "Not authenticated" and that JSON is what appears where the PDF
 * should be. Fetching it through apiFetch and handing the browser a local
 * blob URL keeps the route protected and still shows the file.
 */

/** The file as a blob URL, or an error carrying the server's own message. */
export async function fetchFileUrl(url: string): Promise<string> {
  const response = await apiFetch(url, { timeoutMs: 60000 } as any);

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.error || `That file could not be opened (${response.status}).`);
  }

  const blob = await response.blob();
  return URL.createObjectURL(blob);
}

/** The filename the server suggested, when it sent one. */
function suggestedName(response: Response, fallback: string): string {
  const header = response.headers.get('Content-Disposition') || '';
  const match = header.match(/filename="?([^";]+)"?/i);
  return match ? match[1] : fallback;
}

/** Downloads a file from the API under the name the server gave it. */
export async function downloadFile(url: string, fallbackName = 'document.pdf'): Promise<void> {
  const response = await apiFetch(url, { timeoutMs: 60000 } as any);

  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(body?.error || `That file could not be downloaded (${response.status}).`);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = suggestedName(response, fallbackName);
  document.body.appendChild(link);
  link.click();
  link.remove();

  // Long enough for the download to start, then the memory is given back.
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}
