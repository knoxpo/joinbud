/**
 * A table as CSV. Text that a spreadsheet would run as a formula gets a quote in front. All text is
 * quoted, because some spreadsheets split cells at a semicolon or a tab.
 */
export const toCsv = (rows: readonly (readonly (string | number | undefined)[])[]) =>
  rows
    .map((row) => {
      const cells = row.map((cell = '') => {
        if (typeof cell === 'number') return String(cell);
        const text = cell.replace(/^\s*[=+\-@\t\r]/, "'$&");
        return `"${text.replaceAll('"', '""')}"`;
      });
      return `${cells.join(',')}\r\n`;
    })
    .join('');
