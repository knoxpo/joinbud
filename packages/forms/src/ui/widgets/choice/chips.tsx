import { useEffect, useRef, useState } from 'react';
import type { ChoiceOption, MultiSelectWidgetProps } from '../../types.js';
import { ChoiceContent } from './content.js';

function chipsFitting(widths: readonly number[], width: number, gap: number, maxRows: number) {
  let rows = 1;
  let used = 0;
  for (const [index, chipWidth] of widths.entries()) {
    if (used > 0 && used + gap + chipWidth > width) {
      rows++;
      used = 0;
    }
    if (rows > maxRows) return index;
    used += (used > 0 ? gap : 0) + chipWidth;
  }
  return widths.length;
}

export function ChoiceChips<TData>({
  options,
  chips,
  slots,
}: {
  options: readonly ChoiceOption<TData>[];
  chips: MultiSelectWidgetProps<TData>['chips'];
  slots: MultiSelectWidgetProps<TData>['optionSlots'];
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const maxRows = chips?.mode === 'capped' ? Math.max(1, Math.floor(chips.maxRows)) : undefined;
  const key = JSON.stringify(options.map(({ value }) => value));
  const [fitting, setFitting] = useState<{ key: string; count: number }>();

  useEffect(() => {
    const container = ref.current;
    if (!container || maxRows === undefined) return;
    const elements = container.querySelectorAll<HTMLElement>('[data-choice-chip]');
    const measure = container.querySelector<HTMLElement>('[data-choice-chip-measure]');
    if (!measure) return;

    function measureChips() {
      if (!container || !measure || container.clientWidth === 0) return;
      const width = container.clientWidth;
      const gap = Number.parseFloat(getComputedStyle(container).columnGap) || 0;
      const widths = [...elements].map((item) => item.getBoundingClientRect().width);
      let count = chipsFitting(widths, width, gap, maxRows ?? 1);
      if (count < widths.length) {
        const remainingWidth = measure.getBoundingClientRect().width;
        while (
          count > 0 &&
          chipsFitting([...widths.slice(0, count), remainingWidth], width, gap, maxRows ?? 1) <=
            count
        ) {
          count--;
        }
      }
      setFitting((current) =>
        current?.count === count && current.key === key ? current : { key, count },
      );
    }

    measureChips();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measureChips);
    observer.observe(container);
    for (const element of elements) observer.observe(element);
    return () => observer.disconnect();
  }, [key, maxRows]);

  const visible = maxRows !== undefined && fitting?.key === key ? fitting.count : options.length;
  return (
    <span className="jb-choice-chips" ref={ref}>
      {options.map((option, index) => (
        <span
          className="jb-choice-chip"
          data-choice-chip=""
          data-clipped={index >= visible || undefined}
          aria-hidden={index >= visible || undefined}
          key={option.value}
        >
          <ChoiceContent option={option} placement="chip" slots={slots} />
        </span>
      ))}
      {visible < options.length && (
        <span className="jb-choice-chip jb-choice-chip-summary">
          <span aria-hidden="true">+{options.length - visible}</span>
          <span className="jb-choice-sr-only">{options.length - visible} more selected</span>
        </span>
      )}
      {maxRows !== undefined && (
        <span
          aria-hidden="true"
          className="jb-choice-chip jb-choice-chip-summary"
          data-choice-chip-measure=""
          data-clipped="true"
        >
          +{options.length}
        </span>
      )}
    </span>
  );
}
