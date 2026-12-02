// ─────────────────────────────────────────────────────────────────────────────
// Comparing a presented secret with the configured one.
//
// `a === b` stops at the first differing character, so how long it takes
// says how much of a guess was right, and a secret can be recovered a
// character at a time over enough requests. Both values are hashed to the
// same length first and compared with timingSafeEqual, which takes the same
// time whatever they contain. A missing or empty configured secret never
// matches, so an unset variable cannot open a route.
// ─────────────────────────────────────────────────────────────────────────────

import { createHash, timingSafeEqual } from 'node:crypto';

export function secretsMatch(presented: unknown, expected: unknown): boolean {
  if (typeof expected !== 'string' || expected.length === 0) return false;
  const given = Array.isArray(presented) ? presented[0] : presented;
  if (typeof given !== 'string' || given.length === 0) return false;
  const a = createHash('sha256').update(given).digest();
  const b = createHash('sha256').update(expected).digest();
  return timingSafeEqual(a, b);
}

/** The token from "Authorization: Bearer <token>", or null. */
export function bearerFrom(header: unknown): string | null {
  const value = Array.isArray(header) ? header[0] : header;
  if (typeof value !== 'string') return null;
  const match = /^Bearer\s+(.+)$/i.exec(value.trim());
  return match ? match[1].trim() : null;
}
