/**
 * Lowers `@decorator` functions in one module with the `joinbud-decorators` crate built to WASM.
 * Used by the Vite and Bun plugins; call it directly to wire up another bundler.
 */
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import MagicString, { type SourceMap } from 'magic-string';

/** A `JB-DEC-*` problem with a UTF-16 position in the authored source. */
export interface DecoratorDiagnostic {
  code: string;
  message: string;
  line: number;
  column: number;
}

export interface LowerResult {
  code: string;
  map: SourceMap;
  diagnostics: DecoratorDiagnostic[];
}

interface Exports {
  memory: WebAssembly.Memory;
  jb_alloc(len: number): number;
  jb_free(ptr: number, len: number): void;
  jb_lower(file: number, fileLen: number, src: number, srcLen: number): number;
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

let rawLower: ((file: string, source: string) => string) | undefined;
let chosen: Backend | undefined;

/**
 * The Node-API addon when one is installed for this platform, otherwise WASM. Set
 * `JOINBUD_DECORATORS_BACKEND=wasm` to force WASM.
 */
export function backend(): Backend {
  load();
  return chosen as Backend;
}

function load(): (file: string, source: string) => string {
  if (rawLower) return rawLower;
  if (process.env.JOINBUD_DECORATORS_BACKEND !== 'wasm') {
    const require = createRequire(import.meta.url);
    // A workspace build copies this host's addon here; published installs use the package.
    const local = new URL('../native/joinbud-decorators.node', import.meta.url);
    const name = nativePackages[platformKey()];
    try {
      const addon: { lower(file: string, source: string): string } = existsSync(local)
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
  rawLower = (file, source) => {
    const fileBytes = encoder.encode(file);
    const srcBytes = encoder.encode(source);
    const fp = w.jb_alloc(fileBytes.length);
    const sp = w.jb_alloc(srcBytes.length);
    try {
      new Uint8Array(w.memory.buffer, fp, fileBytes.length).set(fileBytes);
      new Uint8Array(w.memory.buffer, sp, srcBytes.length).set(srcBytes);
      const out = w.jb_lower(fp, fileBytes.length, sp, srcBytes.length);
      return decoder.decode(new Uint8Array(w.memory.buffer, out, w.jb_out_len()));
    } finally {
      w.jb_free(fp, fileBytes.length);
      w.jb_free(sp, srcBytes.length);
    }
  };
  return rawLower;
}

/** A cheap check, so files without `@` never reach the WASM module. */
export function mayHaveDecorators(source: string): boolean {
  return source.includes('@');
}

/**
 * @param file - Module path; its extension picks TS, TSX, JS or JSX parsing.
 * @param source - Module text.
 * @returns The lowered code and source map, or `null` when the module has no decorated function.
 */
export function lower(file: string, source: string): LowerResult | null {
  if (!mayHaveDecorators(source)) return null;
  const srcBytes = encoder.encode(source);
  const raw = load()(file, source);
  const result: {
    edits: { start: number; end: number; text: string }[];
    diagnostics: { code: string; start: number; end: number; message: string }[];
  } = JSON.parse(raw);
  if (!result.edits.length && !result.diagnostics.length) return null;

  // The crate reports UTF-8 byte offsets; MagicString and source maps count UTF-16 units.
  const index = utf16Offsets(srcBytes, [
    ...result.edits.flatMap((e) => [e.start, e.end]),
    ...result.diagnostics.map((d) => d.start),
  ]);
  const s = new MagicString(source);
  for (const e of result.edits) {
    const start = index(e.start);
    const end = index(e.end);
    if (start === end) s.appendLeft(start, e.text);
    else s.overwrite(start, end, e.text);
  }
  return {
    code: s.toString(),
    map: s.generateMap({ hires: true, source: file, includeContent: true }),
    diagnostics: result.diagnostics.map((d) => ({
      code: d.code,
      message: d.message,
      ...position(source, index(d.start)),
    })),
  };
}

/** Formats diagnostics as `file:line:column CODE message` lines. */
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
