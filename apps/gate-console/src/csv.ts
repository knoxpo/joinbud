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
