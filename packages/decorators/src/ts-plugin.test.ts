import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';

const require = createRequire(import.meta.url);
// TS 7 has no JavaScript language service; tsserver plugins are a TS 5/6 feature.
const ts6 = join(
  import.meta.dir,
  '../../../node_modules/.bun/typescript@6.0.3/node_modules/typescript',
);
const init = require('../ts-plugin.cjs');

const decoratorsTypes = join(import.meta.dir, '../dist/index.d.ts');
const files: Record<string, string> = {
  '/app/deco.ts': `import { defineDecorator } from '@joinbud/decorators';
export const cache = (ttl: number) =>
  defineDecorator('cache', (fn: (id: string) => Promise<string>) => fn);
`,
  '/app/users.ts': `import { cache } from './deco.ts';

@cache('sixty')
export async function getUser(id: string) {
  const n: number = id;
  return id;
}
`,
};

test.skipIf(!existsSync(ts6))(
  'tsserver plugin: no TS1206, errors and hovers on the authored text',
  () => {
    const ts = require(ts6);
    const options = {
      strict: true,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      target: ts.ScriptTarget.ES2023,
      allowImportingTsExtensions: true,
      noEmit: true,
      types: [],
      paths: { '@joinbud/decorators': [decoratorsTypes] },
    };
    const read = (f: string) => files[f] ?? (existsSync(f) ? readFileSync(f, 'utf8') : undefined);
    const host = {
      getCompilationSettings: () => options,
      getScriptFileNames: () => Object.keys(files),
      getScriptVersion: () => '1',
      getScriptSnapshot: (f: string) => {
        const text = read(f);
        return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text);
      },
      getCurrentDirectory: () => '/app',
      getDefaultLibFileName: (o: unknown) => ts.getDefaultLibFilePath(o),
      fileExists: (f: string) => read(f) !== undefined,
      readFile: read,
    };
    const languageService = ts.createLanguageService(host);
    const ls = init({ typescript: ts }).create({
      languageServiceHost: host,
      languageService,
      project: { projectService: { logger: { info() {} } } },
    });

    const text = files['/app/users.ts'] as string;
    const diagnostics = [
      ...ls.getSyntacticDiagnostics('/app/users.ts'),
      ...ls.getSemanticDiagnostics('/app/users.ts'),
    ].map((d: { code: number; start: number }) => [d.code, text.slice(d.start, d.start + 7)]);
    expect(diagnostics).not.toContainEqual(expect.arrayContaining([1206]));
    // The bad argument on the `@` line, and the bad assignment in the body.
    expect(diagnostics).toContainEqual([2345, "'sixty'"]);
    expect(diagnostics).toContainEqual([2322, 'n: numb']);

    const hover = ls.getQuickInfoAtPosition('/app/users.ts', text.indexOf('cache('));
    expect(ts.displayPartsToString(hover?.displayParts)).toContain('cache');
    expect(text.slice(hover.textSpan.start, hover.textSpan.start + 5)).toBe('cache');
    const body = ls.getQuickInfoAtPosition('/app/users.ts', text.indexOf('n: number'));
    expect(ts.displayPartsToString(body?.displayParts)).toContain('const n: number');
  },
);
