import { readFileSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { NativeRuntime } from '@joinbud/native-compat';
import { bundle } from './bundle.ts';
import { type NativeDiagnostic, NativeDiagnosticsError } from './diagnostics.ts';
import { analyzeStyles } from './styles.ts';

export interface NativeProject {
  root: string;
  entry: string;
  native?: string;
  /** `"joinbud": { "runtime" }` in package.json. */
  runtime: NativeRuntime;
  /** `"joinbud": { "compute" }` in package.json: Rust compute crate directories. */
  compute: string[];
}

/** Read the native settings of `"joinbud"` in the project's package.json. */
function settings(root: string, localFile: (path: string) => string) {
  let config: { runtime?: unknown; compute?: unknown } = {};
  try {
    config = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8')).joinbud ?? {};
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  const runtime = config.runtime ?? 'node';
  if (runtime !== 'node' && runtime !== 'bun') {
    throw new Error(
      `"joinbud": { "runtime" } must be "node" or "bun", received ${JSON.stringify(runtime)}`,
    );
  }
  const compute = config.compute ?? [];
  if (!Array.isArray(compute) || compute.some((crate) => typeof crate !== 'string')) {
    throw new Error('"joinbud": { "compute" } must list crate directories');
  }
  return { runtime: runtime as NativeRuntime, compute: compute.map(localFile) };
}

export interface PreparedProject {
  built: Awaited<ReturnType<typeof bundle>>;
  styles: Awaited<ReturnType<typeof analyzeStyles>>['styleMap'];
  diagnostics: [];
  /** Style warnings, such as CSS GPUI cannot draw. They do not stop the build. */
  warnings: NativeDiagnostic[];
}

export function projectFiles(root: string, entryArg: string, nativeArg?: string): NativeProject {
  function localFile(path: string): string {
    const file = resolve(root, path);
    const local = relative(root, file);
    if (local === '..' || local.startsWith(`..${sep}`) || isAbsolute(local)) {
      throw new Error(`Expected a project file, received ${path}`);
    }
    return file;
  }
  const entry = localFile(entryArg);
  const native = nativeArg ? localFile(nativeArg) : undefined;
  if (!/\.[jt]sx?$/.test(entry)) {
    throw new Error('The native entry must be a JavaScript or TypeScript file');
  }
  if (native && (!native.endsWith('.ts') || native.endsWith('.d.ts') || entry === native)) {
    throw new Error(
      '--native-module must select a TypeScript implementation module distinct from the React entry',
    );
  }
  return { root, entry, native, ...settings(root, localFile) };
}

export async function prepareProject(
  { root, entry, native, runtime, compute }: NativeProject,
  overlays: ReadonlyMap<string, string> = new Map(),
): Promise<PreparedProject | { built?: undefined; diagnostics: NativeDiagnostic[] }> {
  try {
    const built = await bundle(root, entry, native, overlays, { runtime, compute });
    const styles = await analyzeStyles({ root, inputs: built.inputs, overlays });
    const located = (items: typeof styles.diagnostics) =>
      items.map((item) => ({
        ...item,
        file: resolve(root, item.file),
        code: item.code ?? 'NATIVE_STYLE',
      }));
    const warnings = located(styles.warnings);
    if (styles.diagnostics.length > 0) {
      return { diagnostics: [...located(styles.diagnostics), ...warnings] };
    }
    return { built, styles: styles.styleMap, diagnostics: [], warnings };
  } catch (error) {
    return {
      diagnostics:
        error instanceof NativeDiagnosticsError
          ? error.diagnostics
          : [
              {
                file: entry,
                line: 1,
                column: 1,
                code: 'NATIVE_ANALYZE',
                message: error instanceof Error ? error.message : String(error),
              },
            ],
    };
  }
}
