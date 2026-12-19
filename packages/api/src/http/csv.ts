/**
 * One CSV cell: quoted, quotes doubled, and formula-leading characters neutralised (CSV injection — a cell starting with
 * `=`, `+`, `-`, `@`, tab or CR gets a leading apostrophe so spreadsheets show it as text).
 *
 * @param value - strings as they are; `null` / `undefined` → empty; anything else as JSON.
 * @returns the quoted cell.
 */
export const csvCell = (value: unknown): string => {
  const raw = value === undefined || value === null ? '' : typeof value === 'string' ? value : JSON.stringify(value);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
};
