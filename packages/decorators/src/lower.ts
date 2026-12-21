/**
 * Lowers `@decorator` functions in one module with the `joinbud-decorators` crate built to WASM.
 * Used by the Vite and Bun plugins; call it directly to wire up another bundler.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

/** A `JB-DEC-*` problem with a UTF-16 position in the authored source. */
export interface DecoratorDiagnostic {
  /** `JB-DEC-001` (unsupported target) or `JB-DEC-002` (used before its declaration). */
  code: string;
  /** What is wrong. */
  message: string;
  /** 1-based line. */
  line: number;
  /** 1-based UTF-16 column. */
  column: number;
}

/** A v3 source map from the lowered code back to the authored module. */
export interface SourceMap {
  /** Always 3. */
  version: 3;
  /** The authored module path. */
  sources: string[];
  /** The authored text. */
  sourcesContent: string[];
  /** Always empty. */
  names: string[];
  /** Base64 VLQ segments. */
  mappings: string;
  /** The map as JSON. */
  toString(): string;
  /** The map as a `data:` URL, for a `sourceMappingURL` comment. */
  toUrl(): string;
}

/** 0-based line and UTF-16 character, as in LSP. */
export interface Position {
  /** 0-based line. */
  line: number;
  /** 0-based UTF-16 offset in the line. */
  character: number;
}

/** What {@link lower} returns. */
export interface LowerResult {
  /** The lowered module text. */
  code: string;
  /**
   * Maps a position in `code` back to the authored source.
   * @param position - A position in `code`.
   * @returns The authored position.
   */
  toSource(position: Position): Position;
  /**
   * Maps an authored position into `code`. Inside a decorator it lands on that decorator's copy
   * in the generated call; elsewhere text keeps its place.
   * @param position - An authored position.
   * @returns The position in `code`.
   */
  toGenerated(position: Position): Position;
  /** Source map from `code` to the authored module. */
  map: SourceMap;
  /** `JB-DEC-*` problems; a build should fail on any. */
  diagnostics: DecoratorDiagnostic[];
}

interface Exports {
  memory: WebAssembly.Memory;
  jb_alloc(len: number): number;
  jb_free(ptr: number, len: number): void;
  jb_lower(file: number, fileLen: number, src: number, srcLen: number, check: number): number;
  jb_out_len(): number;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/** Which build lowers modules in this process. */
export type Backend = 'native' | 'wasm';

/** Platform packages published with each release; any other platform uses WASM. */
const nativePackages: Record<string, string> = {
  'darwin-arm64': '@joinbud/decorators-darwin-arm64',
  'darwin-x64': '@joinbud/decorators-darwin-x64',
  'linux-arm64-gnu': '@joinbud/decorators-linux-arm64-gnu',
  'linux-x64-gnu': '@joinbud/decorators-linux-x64-gnu',
  'win32-x64': '@joinbud/decorators-win32-x64',
};

function platformKey(): string {
  const key = `${process.platform}-${process.arch}`;
  if (process.platform !== 'linux') return key;
  const report = process.report?.getReport() as { header?: { glibcVersionRuntime?: string } };
  return `${key}-${report?.header?.glibcVersionRuntime ? 'gnu' : 'musl'}`;
}

let rawLower: ((file: string, source: string, check: boolean) => string) | undefined;
let chosen: Backend | undefined;

/**
 * The Node-API addon when one is installed for this platform, otherwise WASM. Set
 * `JOINBUD_DECORATORS_BACKEND=wasm` to force WASM.
 * @returns `native` or `wasm`.
 */
export function backend(): Backend {
  load();
  return chosen as Backend;
}

function load(): (file: string, source: string, check: boolean) => string {
  if (rawLower) return rawLower;
  if (process.env.JOINBUD_DECORATORS_BACKEND !== 'wasm') {
    const require = createRequire(import.meta.url);
    // A workspace build copies this host's addon here; published installs use the package.
    const local = new URL('../native/joinbud-decorators.node', import.meta.url);
    const name = nativePackages[platformKey()];
    try {
      const addon: { lower(file: string, source: string, check: boolean): string } = existsSync(
        local,
      )
        ? require(fileURLToPath(local))
        : name
          ? require(name)
          : undefined;
      if (addon) {
        chosen = 'native';
        rawLower = addon.lower;
        return rawLower;
      }
    } catch {
      // Not installed for this platform (or optional dependencies were skipped): use WASM.
    }
  }
  const w = new WebAssembly.Instance(
    new WebAssembly.Module(readFileSync(new URL('../dist/lower.wasm', import.meta.url))),
  ).exports as unknown as Exports;
  chosen = 'wasm';
  rawLower = (file, source, check) => {
    const fileBytes = encoder.encode(file);
    const srcBytes = encoder.encode(source);
    const fp = w.jb_alloc(fileBytes.length);
    const sp = w.jb_alloc(srcBytes.length);
    try {
      new Uint8Array(w.memory.buffer, fp, fileBytes.length).set(fileBytes);
      new Uint8Array(w.memory.buffer, sp, srcBytes.length).set(srcBytes);
      const out = w.jb_lower(fp, fileBytes.length, sp, srcBytes.length, check ? 1 : 0);
      return decoder.decode(new Uint8Array(w.memory.buffer, out, w.jb_out_len()));
    } finally {
      w.jb_free(fp, fileBytes.length);
      w.jb_free(sp, srcBytes.length);
    }
  };
  return rawLower;
}

/**
 * A cheap check, so files without `@` never reach the lowering.
 * @param source - Module text.
 * @returns Whether the text could contain a decorated function.
 */
export function mayHaveDecorators(source: string): boolean {
  return source.includes('@');
}

/** How {@link lower} rewrites a module. */
export interface LowerOptions {
  /**
   * `runtime` (default) rewrites decorated functions for bundling. `check` leaves them as
   * written and appends a call that type-checks the decorators, for `tsc` and editors.
   */
  mode?: 'runtime' | 'check';
  /**
   * The module path recorded in each decorated function's metadata, such as `src/users.ts`.
   * Defaults to `file`. Bundlers pass a path relative to the project, so local absolute paths
   * never end up in built code.
   */
  module?: string;
}

/**
 * Lowers the `@decorator` functions of one module.
 * @param file - Module path; its extension picks TS, TSX, JS or JSX parsing.
 * @param source - Module text.
 * @param options - Runtime (default) or check mode.
 * @returns The lowered code and source map, or `null` when the module has no decorated function.
 */
export function lower(
  file: string,
  source: string,
  options: LowerOptions = {},
): LowerResult | null {
  if (!mayHaveDecorators(source)) return null;
  const srcBytes = encoder.encode(source);
  // The crate takes its module name from this path; the source map keeps the real file.
  const raw = load()(options.module ?? file, source, options.mode === 'check');
  const result: {
    edits: { start: number; end: number; text: string; copies: [number, number, number][] }[];
    diagnostics: { code: string; start: number; end: number; message: string }[];
  } = JSON.parse(raw);
  if (!result.edits.length && !result.diagnostics.length) return null;

  // The crate reports UTF-8 byte offsets; source maps and JS strings count UTF-16 units.
  const index = utf16Offsets(srcBytes, [
    ...result.edits.flatMap((e) => [
      e.start,
      e.end,
      ...e.copies.flatMap(([, from, len]) => [from, from + len]),
    ]),
    ...result.diagnostics.map((d) => d.start),
  ]);
  const map = new MapBuilder(source);
  let at = 0;
  for (const e of result.edits) {
    const start = index(e.start);
    map.copy(at, start);
    // Copied decorators point at themselves; the rest of an insertion at where it was inserted.
    const textBytes = encoder.encode(e.text);
    let done = 0;
    for (const [offset, from, len] of e.copies) {
      map.insert(decoder.decode(textBytes.subarray(done, offset)), start);
      map.copyText(decoder.decode(textBytes.subarray(offset, offset + len)), index(from));
      done = offset + len;
    }
    map.insert(decoder.decode(textBytes.subarray(done)), start);
    at = index(e.end);
  }
  map.copy(at, source.length);
  return {
    code: map.code,
    toSource: (p) => map.toSource(p),
    toGenerated: (p) => map.toGenerated(p),
    map: map.finish(file),
    diagnostics: result.diagnostics.map((d) => ({
      code: d.code,
      message: d.message,
      ...position(source, index(d.start)),
    })),
  };
}

const vlqChars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlq(n: number): string {
  let v = n < 0 ? (-n << 1) | 1 : n << 1;
  let out = '';
  do {
    let digit = v & 31;
    v >>>= 5;
    if (v) digit |= 32;
    out += vlqChars[digit];
  } while (v);
  return out;
}

/** Builds the lowered text and a v3 map with one segment per copied run and line start. */
class MapBuilder {
  code = '';
  private lines: string[] = [];
  private line: string[] = [];
  private column = 0;
  private prev = { genColumn: 0, srcLine: 0, srcColumn: 0 };
  private lineStarts: number[] = [0];

  constructor(private readonly source: string) {
    for (let i = 0; i < source.length; i++) if (source[i] === '\n') this.lineStarts.push(i + 1);
  }

  private where(offset: number): [number, number] {
    let lo = 0;
    let hi = this.lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((this.lineStarts[mid] as number) <= offset) lo = mid;
      else hi = mid - 1;
    }
    return [lo, offset - (this.lineStarts[lo] as number)];
  }

  /** Every segment, for position lookups: `copy` runs map one to one, insertions to a point. */
  private runs: {
    line: number;
    column: number;
    srcLine: number;
    srcColumn: number;
    length: number;
    copy: boolean;
  }[] = [];
  private generatedLine = 0;

  private segment(offset: number, length = 1, copy = false) {
    const [srcLine, srcColumn] = this.where(offset);
    this.runs.push({
      line: this.generatedLine,
      column: this.column,
      srcLine,
      srcColumn,
      length,
      copy,
    });
    this.line.push(
      vlq(this.column - this.prev.genColumn) +
        'A' +
        vlq(srcLine - this.prev.srcLine) +
        vlq(srcColumn - this.prev.srcColumn),
    );
    this.prev = { genColumn: this.column, srcLine, srcColumn };
  }

  private newline() {
    this.lines.push(this.line.join(','));
    this.line = [];
    this.generatedLine++;
    this.column = 0;
    this.prev.genColumn = 0;
  }

  /** Text whose characters correspond one to one with `source` from `offset`. */
  copyText(text: string, offset: number) {
    let start = 0;
    for (let i = 0; i <= text.length; i++) {
      if (i < text.length && text[i] !== '\n') continue;
      if (i > start) {
        this.segment(offset + start, i - start, true);
        this.code += text.slice(start, i);
        this.column += i - start;
      }
      if (i < text.length) {
        this.code += '\n';
        this.newline();
      }
      start = i + 1;
    }
  }

  copy(from: number, to: number) {
    this.copyText(this.source.slice(from, to), from);
  }

  /** Generated text that maps, as a whole, to `offset`. */
  insert(text: string, offset: number) {
    const parts = text.split('\n');
    parts.forEach((part, i) => {
      if (i) {
        this.code += '\n';
        this.newline();
      }
      // One segment per character, so a lookup inside the insertion lands on `offset` exactly.
      for (const ch of part) {
        this.segment(offset);
        this.code += ch;
        this.column += ch.length;
      }
    });
  }

  toSource(p: Position): Position {
    let best: (typeof this.runs)[number] | undefined;
    for (const r of this.runs) if (r.line === p.line && r.column <= p.character) best = r;
    if (!best) return p;
    const into = best.copy ? Math.min(p.character - best.column, best.length) : 0;
    return { line: best.srcLine, character: best.srcColumn + into };
  }

  toGenerated(p: Position): Position {
    let fallback: Position | undefined;
    for (const r of this.runs) {
      if (!r.copy || r.srcLine !== p.line) continue;
      if (p.character < r.srcColumn || p.character > r.srcColumn + r.length) continue;
      const at = { line: r.line, character: r.column + p.character - r.srcColumn };
      // A decorator copied after the function beats the blank left in its place.
      if (r.line !== p.line) return at;
      fallback ??= at;
    }
    return fallback ?? p;
  }

  finish(file: string): SourceMap {
    const mappings = [...this.lines, this.line.join(',')].join(';');
    const map = {
      version: 3 as const,
      sources: [file],
      sourcesContent: [this.source],
      names: [],
      mappings,
    };
    const json = () => JSON.stringify(map);
    return {
      ...map,
      toString: json,
      toUrl: () =>
        `data:application/json;charset=utf-8;base64,${Buffer.from(json()).toString('base64')}`,
    };
  }
}

/**
 * Formats diagnostics as `file:line:column CODE message` lines.
 * @param file - Module path to print.
 * @param diagnostics - Diagnostics from {@link lower}.
 * @returns One line per diagnostic.
 */
export function formatDiagnostics(
  file: string,
  diagnostics: readonly DecoratorDiagnostic[],
): string {
  return diagnostics.map((d) => `${file}:${d.line}:${d.column} ${d.code} ${d.message}`).join('\n');
}

function utf16Offsets(bytes: Uint8Array, wanted: number[]): (byte: number) => number {
  const map = new Map<number, number>();
  const targets = new Set(wanted);
  let unit = 0;
  for (let byte = 0; byte <= bytes.length; ) {
    if (targets.has(byte)) map.set(byte, unit);
    if (byte === bytes.length) break;
    const b = bytes[byte] as number;
    const width = b < 0x80 ? 1 : b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    byte += width;
    unit += width === 4 ? 2 : 1;
  }
  return (byte) => {
    const at = map.get(byte);
    if (at === undefined) throw new Error(`Decorator edit at byte ${byte} splits a character`);
    return at;
  };
}

function position(source: string, offset: number): { line: number; column: number } {
  const before = source.slice(0, offset);
  const line = before.split('\n').length;
  return { line, column: offset - before.lastIndexOf('\n') };
}
