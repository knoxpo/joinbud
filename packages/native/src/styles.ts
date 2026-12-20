import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Scanner } from '@tailwindcss/oxide';
import postcss, { type AtRule, type Node, type Root, type Rule } from 'postcss';
import { compile } from 'tailwindcss';
import type { NativeDiagnostic } from './diagnostics.ts';

type StylePoint = Pick<NativeDiagnostic, 'file' | 'line' | 'column'>;

export interface StyleDiagnostic extends StylePoint {
  code?: string;
  severity?: 'error' | 'warning';
  message: string;
}

type Length = number | { rel: number } | 'auto';
type Value = string | number | Length | Shadow[];

interface Shadow {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: number;
  inset?: true;
}

interface StyleDeclaration {
  property: string;
  value: Value;
}

type State = 'hover' | 'focus' | 'focus-visible' | 'active' | 'disabled' | 'group-hover';

export interface StyleRule {
  className: string;
  state?: State;
  group?: string;
  minWidth?: number;
  maxWidth?: number;
  dark?: true;
  declarations: StyleDeclaration[];
}

const unsupported = 'NATIVE_STYLE_UNSUPPORTED';
const tailwind = dirname(fileURLToPath(import.meta.resolve('tailwindcss/index.css')));
const scripts = /\.(?:[cm]?[jt]sx?)$/;

// ---------------------------------------------------------------------------
// Values

/**
 * Replace var() calls, innermost fallbacks included, from the given scopes. A variable that
 * refers to itself stays unresolved, and expansion stops at a fixed size budget.
 */
function resolveVars(
  value: string,
  scopes: readonly ReadonlyMap<string, string>[],
  active: ReadonlySet<string> = new Set(),
  budget = { left: 64 * 1024 },
): string {
  if (!value.includes('var(')) return value;
  budget.left -= value.length;
  if (budget.left < 0) return value;
  let out = '';
  let i = 0;
  while (i < value.length) {
    const start = value.indexOf('var(', i);
    if (start < 0) break;
    out += value.slice(i, start);
    let level = 0;
    let comma = -1;
    let end = start + 3;
    for (; end < value.length; end += 1) {
      const c = value[end];
      if (c === '(') level += 1;
      else if (c === ')' && --level === 0) break;
      else if (c === ',' && level === 1 && comma < 0) comma = end;
    }
    const name = value.slice(start + 4, comma < 0 ? end : comma).trim();
    const known = active.has(name) ? undefined : scopes.find((scope) => scope.has(name))?.get(name);
    if (known === undefined && comma < 0) out += `var(${name})`;
    else {
      const replacement = known ?? value.slice(comma + 1, end).trim();
      const path = known === undefined ? active : new Set([...active, name]);
      out += resolveVars(replacement, scopes, path, budget);
    }
    i = end + 1;
  }
  return out + value.slice(i);
}

function splitTop(text: string, separator: ',' | ' ') {
  const parts: string[] = [];
  let level = 0;
  let current = '';
  for (const c of text) {
    if (c === '(') level += 1;
    if (c === ')') level -= 1;
    if (level === 0 && (separator === ' ' ? /\s/.test(c) : c === separator)) {
      if (current.trim()) parts.push(current.trim());
      current = '';
    } else current += c;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

interface Quantity {
  n: number;
  unit: '' | 'px' | '%';
}

/** Evaluate numbers, lengths and calc() arithmetic; mixed units are left to the caller. */
function quantity(text: string): Quantity | undefined {
  const tokens = text.match(/(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?[a-z%]*|infinity|calc\(|[-+*/()]/gi);
  if (
    !tokens ||
    tokens.join('').replace(/calc\(/gi, '(') !== text.replace(/calc\(/gi, '(').replace(/\s+/g, '')
  ) {
    return undefined;
  }
  let i = 0;
  const unitOf = (raw: string): Quantity | undefined => {
    if (/^infinity$/i.test(raw)) return { n: 9999, unit: '' };
    const m = /^((?:\d+\.?\d*|\.\d+)(?:e-?\d+)?)([a-z%]*)$/i.exec(raw);
    if (!m) return undefined;
    const n = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === '') return { n, unit: '' };
    if (unit === 'px') return { n, unit: 'px' };
    if (unit === 'rem' || unit === 'em') return { n: n * 16, unit: 'px' };
    if (unit === '%') return { n, unit: '%' };
    // ponytail: viewport units resolve against the parent; exact for root-level layouts only.
    if (/^[dsl]?v[wh]$/.test(unit)) return { n, unit: '%' };
    return undefined;
  };
  const combine = (a: Quantity, b: Quantity, op: string): Quantity | undefined => {
    if (op === '*') {
      if (a.unit && b.unit) return undefined;
      return { n: a.n * b.n, unit: a.unit || b.unit };
    }
    if (op === '/') return b.unit || b.n === 0 ? undefined : { n: a.n / b.n, unit: a.unit };
    const unit = a.unit || b.unit;
    if (a.unit && b.unit && a.unit !== b.unit) {
      if (a.n === 0) return b;
      if (b.n === 0) return a;
      return undefined;
    }
    return { n: op === '+' ? a.n + b.n : a.n - b.n, unit };
  };
  const primary = (): Quantity | undefined => {
    const token = tokens[i++];
    if (token === undefined) return undefined;
    if (token === '(' || /^calc\($/i.test(token)) {
      const value = sum();
      return tokens[i++] === ')' ? value : undefined;
    }
    if (token === '-') {
      const value = primary();
      return value && { n: -value.n, unit: value.unit };
    }
    return unitOf(token);
  };
  const product = (): Quantity | undefined => {
    let value = primary();
    while (value && (tokens[i] === '*' || tokens[i] === '/')) {
      const op = tokens[i++];
      const right = primary();
      value = right && combine(value, right, op);
    }
    return value;
  };
  const sum = (): Quantity | undefined => {
    let value = product();
    while (value && (tokens[i] === '+' || tokens[i] === '-')) {
      const op = tokens[i++];
      const right = product();
      value = right && combine(value, right, op);
    }
    return value;
  };
  const value = sum();
  return value && i === tokens.length && Number.isFinite(value.n) ? value : undefined;
}

function px(text: string) {
  const value = quantity(text);
  return value && (value.unit === 'px' || (value.unit === '' && value.n === 0))
    ? value.n
    : undefined;
}

function length(text: string, auto: readonly string[] = ['auto']): Length | undefined {
  if (auto.includes(text)) return 'auto';
  const value = quantity(text);
  if (!value) return undefined;
  if (value.unit === '%') return { rel: value.n / 100 };
  return value.unit === 'px' || value.n === 0 ? value.n : undefined;
}

function number(text: string) {
  const value = quantity(text);
  if (!value) return undefined;
  if (value.unit === '%') return value.n / 100;
  return value.unit === '' ? value.n : undefined;
}

const namedColors = new Map([
  ['transparent', 0],
  ['white', 0xffffffff],
  ['black', 0x000000ff],
]);

function channel(text: string, scale: number) {
  return text.endsWith('%') ? (Number(text.slice(0, -1)) / 100) * scale : Number(text);
}

function pack(r: number, g: number, b: number, a: number) {
  const byte = (v: number) => Math.round(Math.min(255, Math.max(0, v)));
  return ((byte(r) << 24) | (byte(g) << 16) | (byte(b) << 8) | byte(a * 255)) >>> 0;
}

/** Parse a CSS color to 0xRRGGBBAA, using CSS Color 4 OKLab math for oklch. */
export function colorValue(input: string): number | undefined {
  const text = input.trim().toLowerCase();
  if (namedColors.has(text)) return namedColors.get(text);
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex) {
    let digits = hex[1].length <= 4 ? hex[1].replace(/./g, '$&$&') : hex[1];
    if (digits.length === 6) digits += 'ff';
    return Number.parseInt(digits, 16) >>> 0;
  }
  const fn = /^(rgba?|oklch|color-mix)\((.*)\)$/.exec(text);
  if (!fn) return undefined;
  if (fn[1] === 'color-mix') {
    // Tailwind's opacity modifiers mix a color with transparent.
    const [space, first, second] = splitTop(fn[2], ',');
    if (!space?.startsWith('in ') || !first || second !== 'transparent') return undefined;
    const parts = splitTop(first, ' ');
    const weight = parts.length === 2 ? number(parts[1]) : 1;
    const color = colorValue(parts[0]);
    if (color === undefined || weight === undefined) return undefined;
    return ((color & 0xffffff00) | Math.round((color & 0xff) * weight)) >>> 0;
  }
  const [main, alphaText] = fn[2].split('/').map((part) => part.trim());
  const parts = main.includes(',') ? main.split(',').map((p) => p.trim()) : main.split(/\s+/);
  const alphaRaw = alphaText ?? (fn[1] === 'rgba' || parts.length === 4 ? parts[3] : undefined);
  const alpha = alphaRaw === undefined ? 1 : channel(alphaRaw, 1);
  if (fn[1] === 'oklch') {
    if (parts.length !== 3 || parts.some((p) => Number.isNaN(Number.parseFloat(p))))
      return undefined;
    const l = channel(parts[0], 1);
    const chroma = channel(parts[1], 0.4);
    const radians = Number.parseFloat(parts[2]) * (Math.PI / 180);
    const a = chroma * Math.cos(radians);
    const b = chroma * Math.sin(radians);
    const [ll, mm, ss] = [
      (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
      (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
      (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
    ];
    const [r, g, bl] = [
      4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
      -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
      -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
    ].map((linear) => {
      const clamped = Math.min(1, Math.max(0, linear));
      return 255 * (clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * clamped ** (1 / 2.4) - 0.055);
    });
    return Number.isFinite(alpha) ? pack(r, g, bl, alpha) : undefined;
  }
  const rgb = parts.slice(0, 3).map((p) => channel(p, 255));
  if (rgb.length !== 3 || rgb.some((v) => !Number.isFinite(v)) || !Number.isFinite(alpha)) {
    return undefined;
  }
  return pack(rgb[0], rgb[1], rgb[2], alpha);
}

function shadows(text: string): Shadow[] | undefined {
  if (text === 'none') return [];
  const list: Shadow[] = [];
  for (const layer of splitTop(text, ',')) {
    const parts = splitTop(layer, ' ');
    const inset = parts[0] === 'inset' ? parts.shift() : parts.at(-1) === 'inset' && parts.pop();
    const lengths: number[] = [];
    let color = 0x000000ff;
    for (const part of parts) {
      const size = px(part);
      if (size !== undefined && lengths.length < 4) lengths.push(size);
      else {
        const parsed = colorValue(part);
        if (parsed === undefined) return undefined;
        color = parsed;
      }
    }
    if (lengths.length < 2) return undefined;
    const [x, y, blur = 0, spread = 0] = lengths;
    if ((color & 0xff) === 0 || (!x && !y && !blur && !spread)) continue;
    list.push({ x, y, blur, spread, color, ...(inset ? { inset: true as const } : {}) });
  }
  return list;
}

// ---------------------------------------------------------------------------
// Declarations

type Translation = StyleDeclaration[] | string | undefined;

const ignored = new Set([
  'box-sizing',
  'appearance',
  '-webkit-appearance',
  '-moz-appearance',
  '-webkit-font-smoothing',
  '-moz-osx-font-smoothing',
  'text-rendering',
  'font-feature-settings',
  'font-variation-settings',
  '-webkit-tap-highlight-color',
  '-webkit-text-size-adjust',
  'text-size-adjust',
  'outline-offset',
  'forced-color-adjust',
  'scroll-behavior',
  'will-change',
  'text-underline-offset',
  'tab-size',
  'font-variant-numeric',
  '-webkit-box-orient',
]);

const reasons: [RegExp, string][] = [
  [
    /^(?:transform|translate|rotate|scale|perspective|transform-origin|transform-style|backface-visibility)$/,
    'GPUI cannot draw transforms',
  ],
  [/^(?:filter|backdrop-filter|-webkit-backdrop-filter)$/, 'GPUI cannot draw filters'],
  [/^(?:mix-blend-mode|background-blend-mode)$/, 'GPUI cannot draw blend modes'],
  [/^(?:transition|animation)/, 'GPUI does not animate styles'],
  [/^content$/, 'GPUI has no pseudo-element content'],
  [/^(?:mask|-webkit-mask|clip-path)/, 'GPUI cannot draw masks or clip paths'],
  [/^z-index$/, 'GPUI paints in tree order without z-index'],
  [/^order$/, 'GPUI lays out children in tree order'],
  [/^letter-spacing$/, 'GPUI text has no letter spacing'],
  [/^text-transform$/, 'GPUI text has no case transforms'],
  [/^font-family$/, 'GPUI uses the system font stack'],
  [/^background-image$/, 'GPUI draws gradients as their first color stop'],
];

const sides = ['top', 'right', 'bottom', 'left'] as const;
const corners = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;
const logicalSides: Record<string, readonly string[]> = {
  '': sides,
  '-inline': ['left', 'right'],
  '-block': ['top', 'bottom'],
  '-inline-start': ['left'],
  '-inline-end': ['right'],
  '-block-start': ['top'],
  '-block-end': ['bottom'],
  '-x': ['left', 'right'],
  '-y': ['top', 'bottom'],
  ...Object.fromEntries(sides.map((side) => [`-${side}`, [side]])),
};
const logicalCorners: Record<string, string> = {
  'start-start': 'top-left',
  'start-end': 'top-right',
  'end-end': 'bottom-right',
  'end-start': 'bottom-left',
};

const alignValues: Record<string, string> = {
  start: 'start',
  'flex-start': 'start',
  'self-start': 'start',
  end: 'end',
  'flex-end': 'end',
  'self-end': 'end',
  center: 'center',
  stretch: 'stretch',
  baseline: 'baseline',
  'last baseline': 'baseline',
};
const contentValues: Record<string, string> = {
  ...alignValues,
  'space-between': 'space-between',
  'space-around': 'space-around',
  'space-evenly': 'space-evenly',
};
const displays: Record<string, string> = {
  block: 'block',
  'inline-block': 'block',
  inline: 'block',
  'flow-root': 'block',
  flex: 'flex',
  'inline-flex': 'flex',
  grid: 'grid',
  'inline-grid': 'grid',
  none: 'none',
};
const positions: Record<string, string> = {
  absolute: 'absolute',
  fixed: 'absolute',
  relative: 'relative',
  static: 'relative',
};
const overflows: Record<string, string> = {
  visible: 'visible',
  hidden: 'hidden',
  clip: 'hidden',
  auto: 'scroll',
  scroll: 'scroll',
};
const textAligns: Record<string, string> = {
  left: 'left',
  start: 'left',
  center: 'center',
  right: 'right',
  end: 'right',
};
const cursors: Record<string, string> = {
  default: 'arrow',
  pointer: 'pointing-hand',
  text: 'i-beam',
  'vertical-text': 'i-beam-vertical',
  crosshair: 'crosshair',
  grab: 'open-hand',
  grabbing: 'closed-hand',
  move: 'open-hand',
  'not-allowed': 'not-allowed',
  'no-drop': 'not-allowed',
  'context-menu': 'context-menu',
  alias: 'drag-link',
  copy: 'drag-copy',
  'col-resize': 'resize-column',
  'row-resize': 'resize-row',
  'ew-resize': 'resize-left-right',
  'ns-resize': 'resize-up-down',
  'nesw-resize': 'resize-up-right-down-left',
  'nwse-resize': 'resize-up-left-down-right',
  'e-resize': 'resize-right',
  'w-resize': 'resize-left',
  'n-resize': 'resize-up',
  's-resize': 'resize-down',
};

function each<T>(names: readonly string[], prefix: string, value: T | undefined, suffix = '') {
  return value === undefined
    ? undefined
    : names.map((name) => ({ property: `${prefix}${name}${suffix}`, value: value as Value }));
}

function translate(property: string, text: string): Translation {
  if (ignored.has(property)) return [];
  let m: RegExpExecArray | null;
  switch (property) {
    case 'display': {
      const value = displays[text];
      return value ? [{ property, value }] : undefined;
    }
    case 'position': {
      const value = positions[text];
      return value
        ? [{ property, value }]
        : text === 'sticky'
          ? 'GPUI has no sticky positioning'
          : undefined;
    }
    case 'visibility':
      return text === 'visible' || text === 'hidden' || text === 'collapse'
        ? [{ property, value: text === 'visible' ? 'visible' : 'hidden' }]
        : undefined;
    case 'overflow':
    case 'overflow-x':
    case 'overflow-y': {
      const value = overflows[text];
      const axes = property === 'overflow' ? ['x', 'y'] : [property.slice(-1)];
      return value ? axes.map((axis) => ({ property: `overflow-${axis}`, value })) : undefined;
    }
    case 'width':
    case 'height':
    case 'min-width':
    case 'min-height':
    case 'max-width':
    case 'max-height': {
      if (/content$/.test(text)) return `GPUI has no intrinsic "${text}" sizing`;
      const value = length(text, property.startsWith('max') ? ['none'] : ['auto']);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'aspect-ratio': {
      if (text === 'auto') return [];
      const [w, h = '1'] = text.split('/').map((part) => part.trim());
      const value = (number(w) ?? Number.NaN) / (number(h) ?? Number.NaN);
      return Number.isFinite(value) && value > 0 ? [{ property, value }] : undefined;
    }
    case 'flex': {
      const keywords: Record<string, string> = {
        none: '0 0 auto',
        auto: '1 1 auto',
        initial: '0 1 auto',
      };
      const parts = splitTop(keywords[text] ?? text, ' ');
      const grow = number(parts[0] ?? '');
      const shrink = parts.length > 1 ? number(parts[1]) : 1;
      const basis = parts.length > 2 ? length(parts[2]) : { rel: 0 };
      if (grow === undefined || shrink === undefined || basis === undefined) return undefined;
      return [
        { property: 'flex-grow', value: grow },
        { property: 'flex-shrink', value: shrink },
        { property: 'flex-basis', value: basis },
      ];
    }
    case 'flex-grow':
    case 'flex-shrink': {
      const value = number(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'flex-basis': {
      const value = length(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'flex-wrap':
      return ['wrap', 'nowrap', 'wrap-reverse'].includes(text)
        ? [{ property, value: text }]
        : undefined;
    case 'flex-direction':
      return ['row', 'row-reverse', 'column', 'column-reverse'].includes(text)
        ? [{ property, value: text }]
        : undefined;
    case 'align-items':
    case 'align-self':
      if (text === 'normal' || text === 'auto') return [];
      return alignValues[text] ? [{ property, value: alignValues[text] }] : undefined;
    case 'align-content':
    case 'justify-content':
      if (text === 'normal') return [];
      return contentValues[text] ? [{ property, value: contentValues[text] }] : undefined;
    case 'place-content':
    case 'place-items':
    case 'place-self': {
      const [align, justify = align] = splitTop(text, ' ');
      const target = property.replace('place', 'align');
      const first = translate(target, align);
      if (property !== 'place-content' || typeof first !== 'object') return first;
      const second = translate('justify-content', justify);
      return typeof second === 'object' ? [...first, ...second] : second;
    }
    case 'justify-items':
    case 'justify-self':
      return text === 'normal' || text === 'auto' || text === 'stretch'
        ? []
        : 'GPUI has no inline-axis item alignment';
    case 'gap':
    case 'row-gap':
    case 'column-gap': {
      const parts = splitTop(text, ' ');
      const values = parts.map((part) => length(part));
      if (values.some((value) => value === undefined || value === 'auto')) return undefined;
      if (property !== 'gap') return [{ property, value: values[0] as Length }];
      return [
        { property: 'row-gap', value: values[0] as Length },
        { property: 'column-gap', value: (values[1] ?? values[0]) as Length },
      ];
    }
    case 'grid-template-columns':
    case 'grid-template-rows': {
      if (text === 'none') return [];
      m = /^repeat\((\d+), ?minmax\(0, ?1fr\)\)$/.exec(text);
      const count = m
        ? Number(m[1])
        : /^(?:1fr ?)+$/.test(text)
          ? splitTop(text, ' ').length
          : undefined;
      return count === undefined
        ? 'GPUI grids take equal tracks only'
        : [{ property: property.endsWith('columns') ? 'grid-cols' : 'grid-rows', value: count }];
    }
    case 'grid-column':
    case 'grid-row': {
      const axis = property === 'grid-column' ? 'col' : 'row';
      if (text === 'auto') return [];
      if (text === '1 / -1') return [{ property: `${axis}-span`, value: 'full' }];
      m = /^span (\d+) \/ span \1$/.exec(text);
      if (m) return [{ property: `${axis}-span`, value: Number(m[1]) }];
      m = /^(-?\d+) \/ (-?\d+)$/.exec(text);
      if (m)
        return [
          { property: `${axis}-start`, value: Number(m[1]) },
          { property: `${axis}-end`, value: Number(m[2]) },
        ];
      return undefined;
    }
    case 'grid-column-start':
    case 'grid-column-end':
    case 'grid-row-start':
    case 'grid-row-end': {
      if (text === 'auto') return [];
      const target = property.replace('grid-column', 'col').replace('grid-row', 'row');
      return /^-?\d+$/.test(text) ? [{ property: target, value: Number(text) }] : undefined;
    }
    case 'grid-auto-flow':
      return text === 'row' ? [] : 'GPUI grids flow by row';
    case 'border-style':
    case 'border-top-style':
    case 'border-right-style':
    case 'border-bottom-style':
    case 'border-left-style':
    case 'border-inline-style':
    case 'border-block-style':
      if (text === 'solid' || text === 'dashed') return [{ property: 'border-style', value: text }];
      if (text === 'none' || text === 'hidden') return each(sides, 'border-', 0, '-width');
      if (text === 'dotted' || text === 'double')
        return [{ property: 'border-style', value: 'dashed' }];
      return undefined;
    case 'background-color':
    case 'color':
    case 'text-decoration-color':
    case 'outline-color': {
      const value = colorValue(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'background':
      return text === 'none' || text === 'transparent' ? [] : translate('background-color', text);
    case 'background-image':
      return text === 'none' ? [] : undefined;
    case 'opacity': {
      const value = number(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'box-shadow': {
      const value = shadows(text);
      return value && [{ property, value }];
    }
    case 'outline-style':
      return text === 'none' ? [{ property: 'outline-width', value: 0 }] : [];
    case 'outline':
      return text === 'none' || /^\d+px solid transparent$/.test(text)
        ? [{ property: 'outline-width', value: 0 }]
        : undefined;
    case 'outline-width': {
      const value = px(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'font-size':
    case 'text-decoration-thickness': {
      const value = px(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'font-weight': {
      const value = text === 'normal' ? 400 : text === 'bold' ? 700 : number(text);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'font-style':
      return text === 'italic' || text === 'normal' ? [{ property, value: text }] : undefined;
    case 'line-height': {
      if (text === 'normal') return [];
      const ratio = quantity(text);
      if (ratio?.unit === '') return [{ property, value: { rel: ratio.n } }];
      const value = length(text, []);
      return value === undefined ? undefined : [{ property, value }];
    }
    case 'text-align': {
      const value = textAligns[text];
      return value ? [{ property, value }] : undefined;
    }
    case 'text-decoration-line':
    case 'text-decoration':
      return ['underline', 'line-through', 'none'].includes(text)
        ? [{ property: 'text-decoration-line', value: text }]
        : undefined;
    case 'text-decoration-style':
      return text === 'wavy' || text === 'solid' ? [{ property, value: text }] : undefined;
    case 'white-space':
      if (text === 'normal' || text === 'nowrap') return [{ property, value: text }];
      return text === 'pre-wrap' || text === 'pre-line' || text === 'break-spaces'
        ? [{ property, value: 'normal' }]
        : undefined;
    case 'text-overflow':
      return text === 'ellipsis' ? [{ property, value: text }] : text === 'clip' ? [] : undefined;
    case '-webkit-line-clamp':
      return /^\d+$/.test(text)
        ? [{ property: 'line-clamp', value: Number(text) }]
        : text === 'unset'
          ? []
          : undefined;
    case 'cursor':
      return text === 'auto'
        ? []
        : cursors[text]
          ? [{ property, value: cursors[text] }]
          : undefined;
  }

  m = /^(padding|margin|inset|border)((?:-[a-z]+)*?)(-width)?$/.exec(property);
  const edges = m && logicalSides[m[2]];
  if (m && edges && (m[1] !== 'border' || m[3]) && (m[1] === 'border' || !m[3])) {
    if (m[1] === 'border') return each(edges, 'border-', px(text), '-width');
    const parts = splitTop(text, ' ');
    if (parts.length > 4) return undefined;
    if (parts.length > 1 && m[2] === '') {
      const [a, b = a, c = a, d = b] = parts.map((part) => length(part));
      const values = [a, b, c, d];
      if (values.some((value) => value === undefined || (m?.[1] === 'padding' && value === 'auto')))
        return undefined;
      return sides.map((side, i) => ({
        property: `${m?.[1] === 'inset' ? '' : `${m?.[1]}-`}${side}`,
        value: values[i] as Length,
      }));
    }
    const value = length(text);
    if (value === undefined || (m[1] === 'padding' && value === 'auto')) return undefined;
    return each(edges, m[1] === 'inset' ? '' : `${m[1]}-`, value);
  }
  if (sides.includes(property as (typeof sides)[number])) {
    const value = length(text);
    return value === undefined ? undefined : [{ property, value }];
  }
  m = /^border(?:-([a-z]+(?:-[a-z]+)?))?-color$/.exec(property);
  if (m) return each(['border-color'], '', colorValue(text));
  m = /^border(?:-(top|bottom|start|end|left|right)(?:-(left|right|start|end))?)?-radius$/.exec(
    property,
  );
  if (m) {
    const radius = px(text);
    if (radius === undefined) return undefined;
    const names = !m[1]
      ? corners
      : m[2]
        ? [logicalCorners[`${m[1]}-${m[2]}`] ?? `${m[1]}-${m[2]}`]
        : corners.filter((corner) => corner.includes(m?.[1] ?? ''));
    return each(names, 'border-', radius, '-radius');
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Selectors and at-rules

interface Variant {
  className: string;
  state?: State;
  group?: string;
  dark?: true;
  space?: true;
}

function unescapeCss(text: string) {
  return text.replace(/\\(?:([0-9a-fA-F]{1,6}) ?|(.))/g, (_, code, char) =>
    code ? String.fromCodePoint(Number.parseInt(code, 16)) : char,
  );
}

const classToken = /^\.((?:\\[0-9a-fA-F]{1,6} ?|\\[^0-9a-fA-F]|[\w-])+)/;

function parseSelector(input: string): Variant | string {
  let selector = input.trim().replace(/\s+/g, ' ');
  let dark: true | undefined;
  const darkForms = /:where\(\.dark, ?\.dark \*\)|:where\(\.dark \*\)|:is\(\.dark \*\)/;
  if (darkForms.test(selector)) {
    dark = true;
    selector = selector.replace(darkForms, '');
  }
  let group: string | undefined;
  let m = /^:is\(:where\(\.(group(?:\\\/[\w-]+)?)\):hover (\.[^ ]+)\)$/.exec(selector);
  if (m) [group, selector] = [unescapeCss(m[1]), m[2]];
  m = /^(.+):is\(:where\(\.(group(?:\\\/[\w-]+)?)\):hover \*\)$/.exec(selector);
  if (!group && m) [selector, group] = [m[1], unescapeCss(m[2])];
  let space: true | undefined;
  m = /^:where\((.+) > :not\(:last-child\)\)$/.exec(selector);
  if (m) [space, selector] = [true, m[1]];
  const token = classToken.exec(selector);
  if (!token) {
    return /\.[\w\\-]/.test(selector)
      ? `GPUI cannot match the selector "${unescapeCss(input.trim())}"`
      : 'GPUI styles elements by class name only';
  }
  let rest = selector.slice(token[0].length);
  let state: State | undefined = group ? 'group-hover' : undefined;
  for (;;) {
    const pseudo = /^:(hover|focus-visible|focus|active|disabled)(?![\w-])/.exec(rest);
    if (!pseudo) break;
    if (state) return 'GPUI applies one interaction state per style';
    state = pseudo[1] as State;
    rest = rest.slice(pseudo[0].length);
  }
  if (rest) {
    if (
      /^::?(?:before|after|placeholder|selection|marker|file|backdrop|first-letter|first-line)/.test(
        rest,
      )
    ) {
      return 'GPUI has no pseudo-elements';
    }
    return `GPUI cannot match the selector "${unescapeCss(input.trim())}"`;
  }
  return { className: unescapeCss(token[1]), state, group, dark, space };
}

interface Media {
  minWidth?: number;
  maxWidth?: number;
  dark?: true;
  never?: true;
}

function parseMedia(params: string, media: Media): Media | string {
  const next = { ...media };
  for (const raw of params.split(/\s+and\s+/)) {
    const part = raw
      .trim()
      .replace(/^\((.*)\)$/, '$1')
      .trim();
    let m = /^width\s*(>=|>|<=|<)\s*(.+)$/.exec(part) ?? /^(min|max)-width:\s*(.+)$/.exec(part);
    if (m) {
      const value = px(m[2].trim());
      if (value === undefined) return `GPUI cannot evaluate the media query "${params}"`;
      if (m[1] === '>=' || m[1] === '>' || m[1] === 'min')
        next.minWidth = Math.max(next.minWidth ?? 0, value);
      else next.maxWidth = Math.min(next.maxWidth ?? Infinity, m[1] === '<' ? value : value + 0.01);
      continue;
    }
    m = /^(\S+?)\s*:\s*(.+)$/.exec(part);
    const [feature, value] = m ? [m[1], m[2].trim()] : [part, ''];
    if (feature === 'hover' && value === 'hover') continue;
    if (feature === 'prefers-color-scheme') {
      if (value === 'dark') next.dark = true;
      else next.never = true;
      continue;
    }
    if (feature === 'prefers-reduced-motion' && value === 'no-preference') continue;
    if (
      [
        'forced-colors',
        'prefers-contrast',
        'prefers-reduced-motion',
        'print',
        'inverted-colors',
      ].includes(feature)
    ) {
      next.never = true;
      continue;
    }
    return `GPUI cannot evaluate the media query "${params}"`;
  }
  return next;
}

// ---------------------------------------------------------------------------
// Analysis

function pointAt(file: string, text: string, offset: number): StylePoint {
  const before = text.slice(0, offset).split('\n');
  return { file, line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
}

function byteOffsetToChar(text: string, offset: number) {
  return Buffer.from(text).subarray(0, offset).toString('utf8').length;
}

async function readStrict(root: string, overlays: ReadonlyMap<string, string>) {
  try {
    const file = resolve(root, 'package.json');
    const manifest = JSON.parse(overlays.get(file) ?? (await readFile(file, 'utf8')));
    return manifest?.joinbud?.strictStyles === true;
  } catch {
    return false;
  }
}

function insideRoot(root: string, file: string) {
  const path = relative(root, file);
  return !isAbsolute(path) && !path.startsWith(`..${sep}`) && path !== '..';
}

export async function analyzeStyles({
  root,
  inputs,
  overlays = new Map(),
}: {
  root: string;
  inputs: Iterable<string>;
  overlays?: ReadonlyMap<string, string>;
}) {
  const sources = [...new Set([...inputs].map((file) => resolve(root, file)))].filter(
    (file) =>
      insideRoot(root, file) &&
      !relative(root, file).split(sep).includes('node_modules') &&
      (scripts.test(file) || file.endsWith('.css')),
  );
  const read = (file: string) =>
    overlays.get(file) ?? overlays.get(relative(root, file)) ?? readFile(file, 'utf8');
  const content = await Promise.all(sources.map(read));
  const strict = await readStrict(root, overlays);
  const errors: StyleDiagnostic[] = [];
  const warnings: StyleDiagnostic[] = [];
  const seen = new Set<string>();
  // One diagnostic per location and reason; the first declaration it skipped names the detail.
  const warn: Warn = (at, message, detail) => {
    const key = `${at.file}:${at.line}:${at.column}:${message}`;
    if (seen.has(key)) return;
    seen.add(key);
    (strict ? errors : warnings).push({
      ...at,
      code: unsupported,
      severity: strict ? 'error' : 'warning',
      message: detail
        ? `${message} (${detail.length > 80 ? `${detail.slice(0, 77)}...` : detail})`
        : message,
    });
  };

  // Candidates: Tailwind's own scanner over every script the bundle imports.
  const candidates = new Map<string, StylePoint>();
  const stylesheets: { file: string; text: string }[] = [];
  const scanner = new Scanner({});
  for (const [i, source] of sources.entries()) {
    const file = relative(root, source);
    const text = content[i];
    if (file.endsWith('.css')) {
      stylesheets.push({ file, text });
      try {
        postcss.parse(text, { from: file });
      } catch (error) {
        const syntax = error instanceof postcss.CssSyntaxError ? error : undefined;
        errors.push({
          file,
          line: syntax?.line ?? 1,
          column: syntax?.column ?? 1,
          severity: 'error',
          message: syntax?.reason ?? String(error),
        });
      }
      continue;
    }
    const extension = source.slice(source.lastIndexOf('.') + 1);
    for (const { candidate, position } of scanner.getCandidatesWithPositions({
      content: text,
      extension,
    })) {
      if (!candidates.has(candidate)) {
        candidates.set(candidate, pointAt(file, text, byteOffsetToChar(text, position)));
      }
    }
  }
  if (errors.length) return result([], errors, warnings, sources);

  const entryFile =
    stylesheets[0]?.file ?? (sources[0] ? relative(root, sources[0]) : 'package.json');
  const locate = (needle: string): StylePoint => {
    for (const { file, text } of stylesheets) {
      const at = text.indexOf(needle);
      if (at >= 0) return pointAt(file, text, at);
    }
    return { file: entryFile, line: 1, column: 1 };
  };

  // One entry stylesheet: the project's CSS files, with Tailwind added when none imports it.
  const importsTailwind = stylesheets.some(({ text }) =>
    /@import\s+(["'])tailwindcss\1/.test(text),
  );
  const imported = new Set(
    stylesheets.flatMap(({ file, text }) =>
      [...text.matchAll(/@import\s+(["'])(\.{1,2}\/[^"']+)\1/g)].map((m) =>
        resolve(root, dirname(file), m[2]),
      ),
    ),
  );
  const entry = [
    importsTailwind ? '' : '@import "tailwindcss";',
    ...stylesheets
      .map(({ file }) => resolve(root, file))
      .filter((file) => !imported.has(file))
      .map((file) => `@import ${JSON.stringify(file)};`),
  ].join('\n');
  let css: Root;
  try {
    const build = await compile(entry, {
      base: root,
      from: resolve(root, entryFile),
      // No loadModule: analysis also runs on unsaved editor buffers, so @plugin and @config
      // must not execute code. Tailwind reports them as a compile error.
      async loadStylesheet(id, base) {
        if (id === 'tailwindcss' || id.startsWith('tailwindcss/')) {
          const file = id === 'tailwindcss' ? 'index.css' : `${id.slice('tailwindcss/'.length)}`;
          const path = resolve(tailwind, file.endsWith('.css') ? file : `${file}.css`);
          // `tailwindcss/../..` must not reach files outside the Tailwind package.
          if (!insideRoot(tailwind, path))
            throw new Error(`Native stylesheets import Tailwind's own files only, received ${id}`);
          return { path, base: tailwind, content: await readFile(path, 'utf8') };
        }
        const path = base === tailwind ? resolve(tailwind, id) : resolve(base, id);
        if (base === tailwind ? !insideRoot(tailwind, path) : !insideRoot(root, path)) {
          throw new Error(`Native stylesheets import project files only, received ${id}`);
        }
        return { path, base: dirname(path), content: await read(path) };
      },
    });
    const scanned = new Set(candidates.keys());
    if (build.sources.length) {
      const extra = new Scanner({
        sources: build.sources.map((s) => ({ ...s, negated: s.negated })),
      });
      for (const candidate of extra.scan()) {
        if (!candidates.has(candidate)) candidates.set(candidate, locate('@source'));
        scanned.add(candidate);
      }
    }
    css = postcss.parse(build.build([...scanned]));
  } catch (error) {
    errors.push({
      ...locate('@'),
      severity: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
    return result([], errors, warnings, sources);
  }

  // Theme variables, registered property defaults and :root custom properties.
  const globals = new Map<string, string>();
  css.walkAtRules('property', (rule) => {
    rule.walkDecls('initial-value', (decl) => {
      globals.set(rule.params.trim(), decl.value);
    });
  });
  css.walkRules((rule) => {
    if (/^(?::root|:host|html)(?:, ?(?::root|:host|html))*$/.test(rule.selector)) {
      for (const node of rule.nodes) {
        if (node.type === 'decl' && node.prop.startsWith('--')) globals.set(node.prop, node.value);
      }
    }
  });

  const rules: StyleRule[] = [];
  const outputs = new Map<Node, StyleRule[]>();
  const locals = new Map<Rule, Map<string, string>>();

  const skipped = (node: Node) => {
    for (let parent = node.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type !== 'atrule') continue;
      const at = parent as AtRule;
      if (at.name === 'layer' && ['theme', 'base', 'properties'].includes(at.params)) return true;
      if (['property', 'keyframes', 'font-face', 'page', 'counter-style'].includes(at.name))
        return true;
    }
    return false;
  };

  css.walkDecls((decl) => {
    if (skipped(decl)) return;
    // Find the declaring rule and the at-rules that condition it.
    let rule: Rule | undefined;
    let insideSupports = false;
    const atRules: AtRule[] = [];
    for (let parent = decl.parent; parent && parent.type !== 'root'; parent = parent.parent) {
      if (parent.type === 'rule') {
        rule ??= parent as Rule;
      } else if (parent.type === 'atrule') {
        const at = parent as AtRule;
        if (at.name === 'supports' && !rule) insideSupports = true;
        else if (at.name !== 'layer') atRules.unshift(at);
      }
    }
    // Tailwind prints a fallback before each @supports block; the fallback is what GPUI gets.
    if (!rule || insideSupports) return;
    if (/^(?::root|:host|html)(?:, ?(?::root|:host|html))*$/.test(rule.selector)) {
      if (decl.prop.startsWith('--')) return;
    }

    let list = outputs.get(decl.parent as Node);
    if (!list) {
      list = [];
      outputs.set(decl.parent as Node, list);
      let media: Media = {};
      let problem: string | undefined;
      for (const at of atRules) {
        if (at.name !== 'media') {
          problem = `GPUI cannot evaluate @${at.name}`;
          break;
        }
        const parsed = parseMedia(at.params, media);
        if (typeof parsed === 'string') {
          problem = parsed;
          break;
        }
        media = parsed;
      }
      for (const selector of splitTop(fullSelector(rule), ',')) {
        const variant = parseSelector(selector);
        const classes = [
          ...selector.matchAll(/\.((?:\\[0-9a-fA-F]{1,6} ?|\\[^0-9a-fA-F]|[\w-])+)/g),
        ].map((m) => unescapeCss(m[1]));
        const name =
          typeof variant === 'object'
            ? variant.className
            : (classes.find((c) => candidates.has(c)) ?? classes.at(-1) ?? selector);
        const at = candidates.get(name) ?? locate(selector);
        if (typeof variant === 'string' || problem) {
          warn(at, `Native styles skip "${name}": ${problem ?? variant}`);
          continue;
        }
        if (media.never) continue;
        const out: StyleRule & { space?: true; at: StylePoint } = {
          className: variant.className,
          ...(variant.state && { state: variant.state }),
          ...(variant.group && { group: variant.group }),
          ...(media.minWidth !== undefined && { minWidth: media.minWidth }),
          ...(media.maxWidth !== undefined && { maxWidth: media.maxWidth }),
          ...((variant.dark || media.dark) && { dark: true as const }),
          ...(variant.space && { space: true as const }),
          declarations: [],
          at,
        };
        list.push(out);
        rules.push(out);
      }
    }
    if (!list.length) return;

    const scope = locals.get(rule) ?? new Map<string, string>();
    locals.set(rule, scope);
    if (decl.prop.startsWith('--')) {
      scope.set(decl.prop, decl.value);
    }
    const value = resolveVars(decl.value.replace(/\s*!important$/, ''), [scope, globals]).trim();
    for (const out of list as (StyleRule & { space?: true; at: StylePoint })[]) {
      const declarations =
        custom(decl.prop, value, out, warn) ?? standard(decl.prop, value, out, warn, decl.value);
      out.declarations.push(...declarations);
    }
  });

  const output = rules
    .filter((rule) => rule.declarations.length)
    .map(
      ({ space: _space, at: _at, ...rule }: StyleRule & { space?: true; at?: StylePoint }) => rule,
    );
  return result(output, errors, warnings, sources);
}

type Warn = (at: StylePoint, message: string, detail?: string) => void;
type Out = StyleRule & { space?: true; at: StylePoint };

function fullSelector(rule: Rule): string {
  const parent = rule.parent;
  if (parent?.type !== 'rule') return rule.selector;
  const outer = splitTop(fullSelector(parent as Rule), ',');
  return splitTop(rule.selector, ',')
    .flatMap((inner) =>
      outer.map((o) => (inner.includes('&') ? inner.replaceAll('&', o) : `${o} ${inner}`)),
    )
    .join(', ');
}

/** Tailwind's composable custom properties that carry a drawable value. */
function custom(
  property: string,
  value: string,
  out: Out,
  warn: Warn,
): StyleDeclaration[] | undefined {
  if (!property.startsWith('--')) return undefined;
  const label = `"${out.className}"`;
  switch (property) {
    case '--tw-shadow': {
      const list = shadows(value);
      if (!list)
        warn(out.at, `Native styles skip the shadow of ${label}: GPUI cannot read "${value}"`);
      return list ? [{ property: 'box-shadow', value: list }] : [];
    }
    case '--tw-shadow-color':
    case '--tw-ring-color': {
      const color = colorValue(value);
      return color === undefined ? [] : [{ property: property.slice(5), value: color }];
    }
    case '--tw-ring-shadow': {
      const m = /0 0 0 (.+?) (\S+)$/.exec(value);
      const width = m && px(m[1]);
      return width === undefined || width === null
        ? []
        : [{ property: 'ring-width', value: width }];
    }
    case '--tw-gradient-from': {
      const color = colorValue(value);
      return color === undefined ? [] : [{ property: 'background-color', value: color }];
    }
    case '--tw-inset-shadow':
    case '--tw-inset-ring-shadow':
      if (shadows(value)?.length)
        warn(out.at, `Native styles skip ${label}: GPUI draws outer shadows and rings only`);
      return [];
  }
  return [];
}

function standard(
  property: string,
  value: string,
  out: Out,
  warn: Warn,
  raw: string,
): StyleDeclaration[] {
  if (out.space) {
    // space-x/y set margins on children; GPUI flex gaps place the same space between them.
    if (property === 'margin-inline-end' || property === 'margin-block-end') {
      const gap = length(value);
      return gap === undefined || gap === 'auto'
        ? []
        : [{ property: property === 'margin-inline-end' ? 'column-gap' : 'row-gap', value: gap }];
    }
    if (property.startsWith('margin-')) return [];
    warn(
      out.at,
      `Native styles skip "${out.className}": GPUI cannot style children from their parent`,
    );
    return [];
  }
  // A composed box-shadow reads the --tw-* layers translated above.
  if (property === 'box-shadow' && raw.includes('var(--tw-')) return [];
  // sr-only keeps the 1px clipped box; GPUI draws nothing visible there either way.
  if ((property === 'clip-path' && /^(?:inset\(50%\)|none)$/.test(value)) || property === 'clip')
    return [];
  if (property === 'display' && value === '-webkit-box') return [];
  const translated = translate(property, value);
  if (Array.isArray(translated)) return translated;
  const why =
    translated ??
    reasons.find(([pattern]) => pattern.test(property))?.[1] ??
    'GPUI has no equivalent';
  warn(out.at, `Native styles skip "${out.className}": ${why}`, `${property}: ${value}`);
  return [];
}

function result(
  rules: StyleRule[],
  diagnostics: StyleDiagnostic[],
  warnings: StyleDiagnostic[],
  inputs: string[],
) {
  return { styleMap: { version: 2 as const, rules }, diagnostics, warnings, inputs };
}
