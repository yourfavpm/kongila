/**
 * Carrying a filter from one screen to another.
 *
 * The dashboard's whole proposition is that a number is a way into the work
 * behind it: "12 requests past first response" is meant to open the board
 * showing those twelve. Every attention item and KPI tile already carried
 * the filter it stood for — `{ tab: 'hiring-requests', query: { status:
 * 'New Request' } }` — and the page already wrote it into the URL.
 *
 * Nothing ever read it back. Each workspace initialised its filters to the
 * empty set, so the parameter sat in the address bar and the operator
 * landed on an unfiltered list, left to find the twelve themselves. The
 * link looked like it worked, which is worse than it plainly not working.
 *
 * `readFilters` closes that. The empty filter object is the source of
 * truth for which keys exist and what "unset" looks like, so a screen using
 * 'all' as its unset value and one using '' both work, and a query
 * parameter that is not a filter — `tab`, or anything a person pasted —
 * cannot inject a key the screen does not have.
 *
 * Covered by queryFilters.test.ts.
 */

export type FilterSet = Record<string, string>;

/**
 * Seeds a screen's filters from the URL.
 *
 * Only keys the screen declares are read. Everything else in the query is
 * ignored rather than merged, because a filter object with keys the screen
 * does not know about is a filter nobody can clear.
 */
export function readFilters<T extends object>(empty: T, query: Record<string, unknown>): T {
  const seeded: Record<string, unknown> = { ...(empty as Record<string, unknown>) };
  for (const key of Object.keys(empty)) {
    const raw = (query || {})[key];
    // Next gives an array when a parameter repeats. The first wins; a
    // filter is one value, and guessing at a merge would be worse.
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== 'string') continue;
    const trimmed = value.trim();
    if (trimmed) seeded[key] = trimmed;
  }
  return seeded as T;
}

/** Whether the URL carried anything this screen recognises as a filter. */
export function queryHasFilters<T extends object>(empty: T, query: Record<string, unknown>): boolean {
  const seeded = readFilters(empty, query) as Record<string, unknown>;
  const before = empty as Record<string, unknown>;
  return Object.keys(empty).some(key => seeded[key] !== before[key]);
}
