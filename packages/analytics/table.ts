/**
 * Paging a table, without the blank page.
 *
 * The obvious implementation keeps the page number in state and slices the
 * list. It has a failure everybody meets eventually: filter a list while on
 * page 5, the filtered list has two pages, and the slice returns nothing.
 * The table reads as "no results" for a render, which is a sentence an
 * operator will believe about their own data.
 *
 * Resetting the page in an effect fixes it one render too late — the empty
 * slice has already been painted. So the clamp happens here, in the
 * calculation, rather than in a state update afterwards: an out-of-range
 * page resolves to the last real page, every time it is asked.
 *
 * Covered by table.test.ts.
 */

export interface Page<T> {
  /** The page actually shown, after clamping. May differ from the one asked for. */
  page: number;
  pageCount: number;
  rows: T[];
  /** 1-based position of the first and last row, for "Showing 26–50 of 180". */
  from: number;
  to: number;
  total: number;
}

export function paginate<T>(items: T[], page: number, size: number): Page<T> {
  const list = Array.isArray(items) ? items : [];
  const perPage = Number.isFinite(size) && size > 0 ? Math.floor(size) : 25;
  const total = list.length;

  // An empty list is one page, not zero. Zero pages means "page 1 of 0",
  // which is a sentence nobody can act on.
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const asked = Number.isFinite(page) ? Math.floor(page) : 0;
  const current = Math.min(Math.max(asked, 0), pageCount - 1);

  const start = current * perPage;
  const rows = list.slice(start, start + perPage);

  return {
    page: current,
    pageCount,
    rows,
    from: total === 0 ? 0 : start + 1,
    to: total === 0 ? 0 : start + rows.length,
    total
  };
}

/**
 * What the row count under a table should say.
 *
 * Says when a list has been filtered, because "Showing 12 of 12" under a
 * search that matched twelve out of four hundred reads as a platform with
 * twelve records in it.
 */
export function pageSummary(page: Page<unknown>, unfilteredTotal?: number): string {
  if (page.total === 0) return 'Nothing to show';
  const base = page.pageCount === 1
    ? `${page.total} ${page.total === 1 ? 'result' : 'results'}`
    : `Showing ${page.from}–${page.to} of ${page.total}`;
  const all = Number(unfilteredTotal);
  if (Number.isFinite(all) && all > page.total) return `${base}, filtered from ${all}`;
  return base;
}
