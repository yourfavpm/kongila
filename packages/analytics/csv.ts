/**
 * CSV for exports people open in a spreadsheet.
 *
 * Two things this gets right that a join on commas does not.
 *
 * Every field is quoted and internal quotes are doubled, so a company called
 * `Harrison, Bell & Co.` or a note containing a line break stays in one cell
 * instead of silently shifting every column after it.
 *
 * A value starting with `=`, `+`, `-` or `@` is prefixed with an apostrophe.
 * Excel and Sheets treat those as the start of a formula, so a name like
 * `=Factory` arrives as a broken calculation at best — and as something that
 * can be made to run at worst. The apostrophe is not shown to the reader; it
 * tells the spreadsheet the cell is text.
 *
 * Lines end CRLF because that is what RFC 4180 says and what Excel expects.
 */

export type CsvColumn<T> = [label: string, read: (row: T) => unknown];

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '""';
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

export function csvDocument<T>(columns: Array<CsvColumn<T>>, rows: T[]): string {
  const header = columns.map(([label]) => csvCell(label)).join(',');
  const body = rows.map(row => columns.map(([, read]) => csvCell(read(row))).join(','));
  return [header, ...body].join('\r\n');
}

/** `kongila-clients-2026-12-22.csv`. Dated so two exports never collide. */
export function csvFileName(subject: string, now: Date = new Date()): string {
  return `kongila-${subject}-${now.toISOString().slice(0, 10)}.csv`;
}
