import { isAbsolute, relative, resolve, sep } from 'node:path';
import { bundle } from './bundle.ts';
import { type NativeDiagnostic, NativeDiagnosticsError } from './diagnostics.ts';
import { analyzeStyles } from './styles.ts';

export interface NativeProject {
  root: string;
  entry: string;
  native?: string;
}

export interface PreparedProject {
  built: Awaited<ReturnType<typeof bundle>>;
  styles: Awaited<ReturnType<typeof analyzeStyles>>['styleMap'];
  diagnostics: [];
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
  return { root, entry, native };
}

export async function prepareProject(
  { root, entry, native }: NativeProject,
  overlays: ReadonlyMap<string, string> = new Map(),
): Promise<PreparedProject | { built?: undefined; diagnostics: NativeDiagnostic[] }> {
  try {
    const built = await bundle(root, entry, native, overlays);
    const styles = await analyzeStyles({ root, inputs: built.inputs, overlays });
    if (styles.diagnostics.length > 0) {
      return {
        diagnostics: styles.diagnostics.map((item) => ({
          ...item,
          file: resolve(root, item.file),
          code: 'NATIVE_STYLE',
        })),
      };
    }
    return { built, styles: styles.styleMap, diagnostics: [] };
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
