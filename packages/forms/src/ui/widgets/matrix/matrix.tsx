import { useMemo } from 'react';
import type { MatrixSource, MatrixValue, MatrixWidgetProps } from '../../types.js';
import { useWidgetRequest } from '../choice/request.js';

function useMatrixAxes(source: MatrixSource, active: boolean) {
  const load = useMemo(() => {
    if (!active) return undefined;
    if (typeof source === 'function') return (signal: AbortSignal) => source({ signal });
    if ('load' in source) return (signal: AbortSignal) => source.load({ signal });
    return undefined;
  }, [source, active]);
  const request = useWidgetRequest(load);
  const axes =
    typeof source === 'function' || 'load' in source
      ? request.status === 'ready'
        ? request.data
        : undefined
      : source;
  return { axes, request };
}

function updateCell(
  matrix: MatrixValue,
  row: string,
  column: string,
  multiple: boolean,
  checked: boolean,
): MatrixValue {
  if (!multiple) return { ...(matrix as Record<string, string>), [row]: column };
  const current = matrix[row];
  const selected = Array.isArray(current) ? current : [];
  const rowValues = checked
    ? [...new Set([...selected, column])]
    : selected.filter((id) => id !== column);
  if (rowValues.length) return { ...(matrix as Record<string, string[]>), [row]: rowValues };
  const next = { ...(matrix as Record<string, string[]>) };
  delete next[row];
  return next;
}

export function DefaultMatrix({
  value,
  onValueChange,
  control,
  axes: source,
  className,
  selection,
}: MatrixWidgetProps) {
  const { axes, request } = useMatrixAxes(source, !control.hidden);
  const multiple = selection === 'multiple';
  const firstRow = axes?.rows.findIndex((row) => !row.disabled) ?? -1;
  const firstColumn = axes?.columns.findIndex((column) => !column.disabled) ?? -1;
  const hasFocusCell = firstRow >= 0 && firstColumn >= 0;
  const { onBlur, disabled, 'data-joinbud-field': nodeId, ...attributes } = control;

  return (
    <fieldset
      id={hasFocusCell ? undefined : control.id}
      hidden={attributes.hidden}
      data-joinbud-matrix="joinbud-matrix"
      data-joinbud-field={!hasFocusCell && !disabled ? nodeId : undefined}
      className={className}
      disabled={disabled}
      aria-label={control['aria-label']}
      aria-labelledby={control['aria-labelledby']}
      aria-describedby={control['aria-describedby']}
      tabIndex={!hasFocusCell && !disabled ? -1 : undefined}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onBlur();
      }}
    >
      {request.status === 'loading' && <div role="status">Loading matrix choices…</div>}
      {request.status === 'error' && (
        <div className="jb-matrix-notice">
          <span role="status">Could not load matrix choices.</span>
          <button type="button" onClick={request.retry}>
            Retry
          </button>
        </div>
      )}
      {axes && (
        <table
          className="jb-matrix-table"
          aria-label={control['aria-label']}
          aria-labelledby={control['aria-labelledby']}
        >
          <thead>
            <tr>
              <td />
              {axes.columns.map((column) => (
                <th scope="col" key={column.value}>
                  {column.label}
                  {column.subtitle && <span className="jb-matrix-subtitle">{column.subtitle}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {axes.rows.map((row, rowIndex) => (
              <tr key={row.value}>
                <th scope="row">
                  {row.label}
                  {row.subtitle && <span className="jb-matrix-subtitle">{row.subtitle}</span>}
                </th>
                {axes.columns.map((column, columnIndex) => {
                  const first = rowIndex === firstRow && columnIndex === firstColumn;
                  const answer = value[row.value];
                  return (
                    <td key={column.value}>
                      <input
                        id={first ? control.id : undefined}
                        data-joinbud-field={first ? nodeId : undefined}
                        type={multiple ? 'checkbox' : 'radio'}
                        name={`${control.id}-${row.value}`}
                        value={column.value}
                        aria-label={`${row.label}: ${column.label}`}
                        aria-describedby={control['aria-describedby']}
                        aria-invalid={control['aria-invalid']}
                        aria-readonly={control['aria-readonly']}
                        disabled={disabled || row.disabled || column.disabled}
                        checked={
                          multiple
                            ? Array.isArray(answer) && answer.includes(column.value)
                            : answer === column.value
                        }
                        onChange={(event) => {
                          if (control['aria-readonly']) return;
                          onValueChange(
                            updateCell(
                              value,
                              row.value,
                              column.value,
                              multiple,
                              event.currentTarget.checked,
                            ),
                          );
                        }}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </fieldset>
  );
}
