import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss, { type ChildNode, type Declaration } from 'postcss';
import { compile } from 'tailwindcss';
import ts from 'typescript';
import type { NativeDiagnostic } from './diagnostics.ts';

type StylePoint = Pick<NativeDiagnostic, 'file' | 'line' | 'column'>;
type StyleDiagnostic = Omit<NativeDiagnostic, 'code'>;

interface StyleDeclaration {
  property: string;
  value: string | number;
}

interface StyleRule {
  className: string;
  declarations: StyleDeclaration[];
}

const tailwind = dirname(fileURLToPath(import.meta.resolve('tailwindcss/index.css')));
const cssEntry = '@import "tailwindcss";';
const themeProperties = /^(?:--color-[a-z0-9-]+|--radius-[a-z0-9-]+|--spacing)$/;
const className = /^-?[a-z][a-z0-9-]*$/;

const lengths = new Set([
  'gap',
  'column-gap',
  'row-gap',
  'padding',
  'padding-inline',
  'padding-block',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'margin',
  'margin-inline',
  'margin-block',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'width',
  'height',
  'max-width',
  'max-height',
  'border-radius',
  'border-width',
  'font-size',
]);
const percentages = new Set(['width', 'height', 'max-width', 'max-height']);
const colors = new Set(['background-color', 'color', 'border-color']);
const choices = new Map([
  ['display', ['block', 'flex', 'none']],
  ['flex-direction', ['row', 'row-reverse', 'column', 'column-reverse']],
  ['align-items', ['flex-start', 'center', 'flex-end', 'stretch', 'baseline']],
  [
    'justify-content',
    ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly'],
  ],
  ['text-align', ['left', 'center', 'right']],
]);

function staticStrings(expression: ts.Node): string[] | undefined {
  if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
    return [expression.text];
  }
  if (ts.isParenthesizedExpression(expression)) return staticStrings(expression.expression);
  if (ts.isIdentifier(expression) && expression.text === 'undefined') {
    return [];
  }
  if (ts.isConditionalExpression(expression)) {
    const yes = staticStrings(expression.whenTrue);
    const no = staticStrings(expression.whenFalse);
    if (yes && no) return [...yes, ...no];
  }
  return undefined;
}

function extractClasses(
  file: string,
  text: string,
  candidates: Map<string, StylePoint>,
  diagnostics: StyleDiagnostic[],
) {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node: ts.Node) {
    if (ts.isJsxAttribute(node) && node.name.getText(source) === 'className') {
      const { line, character } = source.getLineAndCharacterOfPosition(node.getStart(source));
      const location = { file, line: line + 1, column: character + 1 };
      const value = node.initializer;
      const strings =
        value && ts.isJsxExpression(value)
          ? value.expression && staticStrings(value.expression)
          : value && staticStrings(value);
      if (!strings)
        diagnostics.push({
          ...location,
          message: 'Native className requires string literals or conditional literals',
        });
      for (const value of strings ?? []) {
        for (const token of value.split(/\s+/).filter(Boolean)) {
          if (!candidates.has(token)) candidates.set(token, location);
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
}

function inspectStylesheet(file: string, text: string, diagnostics: StyleDiagnostic[]) {
  const declarations = [];
  try {
    const css = postcss.parse(text, { from: file });
    for (const node of css.nodes) {
      if (node.type === 'comment') continue;
      if (
        node.type === 'atrule' &&
        node.name === 'import' &&
        /^(?:"tailwindcss"|'tailwindcss')$/.test(node.params)
      )
        continue;
      if (node.type === 'atrule' && node.name === 'theme' && !node.params && node.nodes) {
        for (const decl of node.nodes) {
          if (decl.type === 'comment') continue;
          if (
            decl.type === 'decl' &&
            !decl.important &&
            themeProperties.test(decl.prop) &&
            validThemeValue(decl.prop, decl.value)
          ) {
            declarations.push(decl.toString());
          } else {
            diagnostics.push({
              file,
              ...sourcePoint(decl),
              message: 'Native @theme accepts color, spacing and radius tokens with literal values',
            });
          }
        }
        continue;
      }
      diagnostics.push({
        file,
        ...sourcePoint(node),
        message: 'Native CSS accepts @import "tailwindcss" and supported @theme declarations',
      });
    }
  } catch (error) {
    const syntax = error instanceof postcss.CssSyntaxError ? error : undefined;
    diagnostics.push({
      file,
      line: syntax?.line ?? 1,
      column: syntax?.column ?? 1,
      message: syntax?.reason ?? String(error),
    });
  }
  return declarations;
}

function sourcePoint(node: ChildNode) {
  return { line: node.source?.start?.line ?? 1, column: node.source?.start?.column ?? 1 };
}

function validThemeValue(property: string, value: string) {
  return property.startsWith('--color-')
    ? colorValue(value) !== undefined
    : sizeValue(value) !== undefined;
}

function resolveVars(value: string, variables: ReadonlyMap<string, string>) {
  let resolved = value;
  for (let i = 0; i < 16 && resolved.includes('var('); i += 1) {
    const next = resolved.replace(
      /var\((--[\w-]+)(?:,\s*([^()]*(?:\([^()]*\)[^()]*)*))?\)/g,
      (call, name, fallback) => variables.get(name) ?? fallback ?? call,
    );
    if (next === resolved) break;
    resolved = next;
  }
  return resolved;
}

function sizeValue(text: string): number | undefined {
  if (text === '0') return 0;
  const length = /^(-?\d+(?:\.\d+)?)(px|rem)$/.exec(text);
  if (length) return Number(length[1]) * (length[2] === 'rem' ? 16 : 1);
  const product = /^calc\((.+) \* (-?\d+(?:\.\d+)?)\)$/.exec(text);
  if (!product) return undefined;
  const size = sizeValue(product[1]);
  return size === undefined ? undefined : size * Number(product[2]);
}

function ratioValue(text: string) {
  const calc = /^calc\((\d+(?:\.\d+)?) \/ (\d+(?:\.\d+)?)\)$/.exec(text);
  const value = calc ? Number(calc[1]) / Number(calc[2]) : Number(text);
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

// CSS Color 4 OKLab conversion to linear sRGB, then clamp to the display gamut.
function colorValue(text: string) {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text);
  if (hex) return Number.parseInt(hex[1].length === 3 ? hex[1].replace(/./g, '$&$&') : hex[1], 16);
  const color = /^oklch\((\d+(?:\.\d+)?)(%?) (\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?)\)$/.exec(text);
  if (!color) return undefined;
  const l = Number(color[1]) / (color[2] ? 100 : 1);
  const radians = Number(color[4]) * (Math.PI / 180);
  const a = Number(color[3]) * Math.cos(radians);
  const b = Number(color[3]) * Math.sin(radians);
  const [ll, mm, ss] = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ];
  return [
    4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss,
    -1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss,
    -0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss,
  ].reduce((rgb, linear) => {
    const srgb = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
    return rgb * 256 + Math.round(255 * Math.min(1, Math.max(0, srgb)));
  }, 0);
}

function declaration(
  node: Declaration,
  variables: ReadonlyMap<string, string>,
): StyleDeclaration | undefined {
  const { prop: property } = node;
  const text = resolveVars(node.value, variables);
  let value: string | number | undefined;
  if (lengths.has(property)) {
    value = sizeValue(text);
    if (value === undefined && percentages.has(property) && /^\d+(?:\.\d+)?%$/.test(text)) {
      return { property: `${property}-relative`, value: Number(text.slice(0, -1)) / 100 };
    }
  } else if (colors.has(property)) {
    value = colorValue(text);
  } else if (choices.get(property)?.includes(text)) {
    value = text;
  } else if (property === 'font-weight' && /^[1-9]00$/.test(text)) {
    value = Number(text);
  } else if (property === 'line-height') {
    value = ratioValue(text);
  } else if (
    property === 'border-style' &&
    (text === 'solid' || text === 'var(--tw-border-style)')
  ) {
    value = 'solid';
  }
  return value === undefined || (typeof value === 'number' && !Number.isFinite(value))
    ? undefined
    : { property, value };
}

async function utilityRules(
  candidates: ReadonlyMap<string, StylePoint>,
  theme: readonly string[],
  diagnostics: StyleDiagnostic[],
): Promise<StyleRule[]> {
  const build = await compile(`${cssEntry}\n@theme { ${theme.join(';')} }`, {
    base: tailwind,
    async loadStylesheet(id) {
      const file = id === 'tailwindcss' ? 'index.css' : id.replace(/^\.\//, '');
      if (!['index.css', 'preflight.css', 'theme.css', 'utilities.css'].includes(file)) {
        throw new Error(`Unsupported native stylesheet import ${id}`);
      }
      const path = resolve(tailwind, file);
      return { path, base: tailwind, content: await readFile(path, 'utf8') };
    },
  });

  const css = postcss.parse(
    build.build([...candidates.keys()].filter((token) => className.test(token))),
  );
  const variables = new Map<string, string>();
  css.walkAtRules('layer', (layer) => {
    if (layer.params === 'theme')
      layer.walkDecls((node) => {
        variables.set(node.prop, node.value);
      });
  });
  const rules: StyleRule[] = [];
  const admitted = new Set<string>();
  css.walkAtRules('layer', (layer) => {
    if (layer.params !== 'utilities') return;
    for (const rule of layer.nodes ?? []) {
      if (rule.type !== 'rule' || !rule.selector.startsWith('.')) continue;
      const token = rule.selector.slice(1);
      if (!candidates.has(token)) continue;
      const declarations = [];
      let valid = true;
      for (const node of rule.nodes) {
        if (node.type !== 'decl' || node.important) {
          valid = false;
          break;
        }
        if (node.prop === '--tw-font-weight') continue;
        const style = declaration(node, variables);
        if (!style) {
          valid = false;
          break;
        }
        declarations.push(style);
      }
      if (valid && declarations.length) {
        admitted.add(token);
        rules.push({ className: token, declarations });
      }
    }
  });
  for (const [token, location] of candidates) {
    if (!admitted.has(token))
      diagnostics.push({ ...location, message: `Unsupported native Tailwind class "${token}"` });
  }
  return rules;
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
  const sources = [...new Set([...inputs].map((file) => resolve(root, file)))].filter((file) => {
    const path = relative(root, file);
    return (
      !isAbsolute(path) &&
      !path.startsWith(`..${sep}`) &&
      !path.split(sep).includes('node_modules') &&
      /\.(?:[jt]sx|css)$/.test(path)
    );
  });
  const content = await Promise.all(
    sources.map(
      (file) => overlays.get(file) ?? overlays.get(relative(root, file)) ?? readFile(file, 'utf8'),
    ),
  );
  const candidates = new Map<string, StylePoint>();
  const diagnostics: StyleDiagnostic[] = [];
  const theme: string[] = [];
  for (const [i, source] of sources.entries()) {
    const file = relative(root, source);
    if (file.endsWith('.css')) theme.push(...inspectStylesheet(file, content[i], diagnostics));
    else extractClasses(file, content[i], candidates, diagnostics);
  }
  const rules =
    candidates.size && !diagnostics.length
      ? await utilityRules(candidates, theme, diagnostics)
      : [];
  return { styleMap: { version: 1 as const, rules }, diagnostics, inputs: sources };
}
