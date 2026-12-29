// Turns rows into text for the clipboard: tab-separated or CSV.

// Spreadsheets run a cell as a formula if it starts with one of these, also
// after spaces or quotes. A leading apostrophe makes them treat it as text.
const FORMULA = /^[\s"']*[=+\-@＝＋－＠]/;

const clean = (cell) => {
  const s = String(cell).replace(/[\t\r\n]+/g, ' ');
  return FORMULA.test(s) ? "'" + s : s;
};
const quote = (s) => `"${s.replaceAll('"', '""')}"`;

// Pastes into spreadsheet columns, and stays readable in a text editor.
export const toTsv = (rows) => rows.map((r) => r.map(clean)
  .map((s) => (s.includes('"') ? quote(s) : s)).join('\t')).join('\n');

// Every cell is quoted, so separators inside a name cannot start a new cell.
export const toCsv = (rows) => rows.map((r) => r.map((c) => quote(clean(c))).join(',')).join('\r\n');
