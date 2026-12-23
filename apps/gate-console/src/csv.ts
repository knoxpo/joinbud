/** Reads a table that commas, semicolons or tabs separate, whichever the first line has most of. */
export function readCsv(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '');
  const [first = ''] = source.split(/\r?\n/, 1);
  const count = (mark: string) => first.split(mark).length;
  const [mark = ','] = [',', ';', '\t'].sort((a, b) => count(b) - count(a));
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((one) => one.trim())) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const at = source[i];
    if (quoted) {
      if (at !== '"') cell += at;
      else if (source[i + 1] === '"') cell += source[i++];
      else quoted = false;
    } else if (at === '"' && !cell) quoted = true;
    else if (at === mark) {
      row.push(cell);
      cell = '';
    } else if (at === '\n') endRow();
    else if (at !== '\r') cell += at;
  }
  endRow();
  return rows;
}

/**
 * A table as CSV. Text that a spreadsheet would run as a formula gets an apostrophe in front, also
 * inside a cell: one that splits at semicolons or tabs does not see the quotes around the cell.
 */
export const toCsv = (rows: readonly (readonly (string | number | undefined)[])[]) =>
  rows
    .map((row) => {
      const cells = row.map((cell = '') => {
        if (typeof cell === 'number') return String(cell);
        const text = cell
          .replace(/^[\t\r]/, "'$&")
          .replace(/(^|[;,\t\r\n])(?=["\s]*[=+\-@])/g, "$1'");
        return `"${text.replaceAll('"', '""')}"`;
      });
      return `${cells.join(',')}\r\n`;
    })
    .join('');
