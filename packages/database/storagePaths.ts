// ─────────────────────────────────────────────────────────────────────────────
// Whose file is this?
//
// Every link to a stored file is signed on the way out (signedUrls.ts), so a
// row that holds a storage path is, in effect, a key to that file. The
// signing trusted whatever path the row held, and the routes that write those
// rows took the path from the request. A candidate could save a document
// pointing at another candidate's passport, or a message "attachment" pointing
// at someone's signed contract, and the next read handed them a working link.
//
// Paths are checked when they are written: a link to Kongila storage must sit
// in a folder the caller uploads to. Links that are not Kongila storage at
// all (an external portfolio, a data URI) are left alone, because there is
// nothing to sign and so nothing to steal.
//
// Pure, so it can be tested without a database.
// ─────────────────────────────────────────────────────────────────────────────

/** Matches both public and already-signed Supabase storage object URLs. */
const STORAGE_URL = /\/storage\/v1\/object\/(?:public|sign)\/([^/?]+)\/([^?#]+)/;

/** Pulls the bucket and object path out of a storage URL, or null if it isn't one. */
export function parseStorageUrl(value: unknown): { bucket: string; path: string } | null {
  if (typeof value !== 'string' || !value.includes('/storage/v1/object/')) return null;
  const match = value.match(STORAGE_URL);
  if (!match) return null;
  const bucket = match[1];
  let path = match[2];
  try {
    path = decodeURIComponent(path);
  } catch {
    // Leave the raw path if it isn't valid percent-encoding.
  }
  if (!bucket || !path) return null;
  return { bucket, path };
}

export interface OwnedFolder {
  bucket: string;
  /** Folder prefixes, without a trailing slash. Empty strings are ignored. */
  prefixes: string[];
}

/**
 * Null when the link is acceptable, or a sentence saying why it is not.
 */
export function storedFileProblem(url: unknown, allowed: OwnedFolder[]): string | null {
  if (url == null || url === '') return null;
  if (typeof url !== 'string') return 'That file link is not valid.';

  const parsed = parseStorageUrl(url);
  if (!parsed) {
    // Looks like our storage but would not parse: refuse rather than guess.
    return url.includes('/storage/v1/') ? 'That file link is not valid.' : null;
  }

  // "a/../b" would pass a prefix test and resolve somewhere else.
  const segments = parsed.path.split('/');
  if (segments.some(segment => segment === '..' || segment === '.')) {
    return 'That file link is not valid.';
  }

  const ok = allowed.some(folder =>
    folder.bucket === parsed.bucket
    && folder.prefixes.some(prefix => prefix && parsed.path.startsWith(`${prefix}/`)));

  return ok ? null : 'That file is not one you uploaded. Upload it again and retry.';
}
