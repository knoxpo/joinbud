/** A table as CSV. Text that a spreadsheet would run as a formula gets a quote in front. */
export const toCsv = (rows: readonly (readonly (string | number | undefined)[])[]) =>
  rows
    .map((row) => {
      const cells = row.map((cell = '') => {
        const text = typeof cell === 'string' ? cell.replace(/^[=+\-@\t\r]/, "'$&") : String(cell);
        return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      });
      return `${cells.join(',')}\r\n`;
    })
    .join('');
