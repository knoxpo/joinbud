import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import type ts from '../apps/docs/node_modules/typescript-api';

// A-57: after `routes generate` saves a new route ID, the TypeScript language service offers it
// inside a NavigationTarget routeId string without restarting the service.
test('TypeScript completes a route ID added by routes generate', () => {
  const repo = resolve(import.meta.dir, '..');
  // The JavaScript language-service API (TypeScript 6) is installed for the docs generator.
  const typescript: typeof ts = createRequire(join(repo, 'apps/docs/package.json'))(
    'typescript-api',
  );
  // Inside the compiled-routes fixture so `@joinbud/router` resolves through its workspace link.
  const cache = join(repo, 'apps/compiled-routes/.cache');
  mkdirSync(cache, { recursive: true });
  const dir = mkdtempSync(join(cache, 'completions-'));
  const generate = () => {
    const result = Bun.spawnSync([join(repo, 'target/debug/joinbud'), 'routes', 'generate'], {
      cwd: dir,
    });
    expect(result.exitCode, result.stderr.toString()).toBe(0);
  };
  const addRoute = (id: string) => {
    mkdirSync(join(dir, 'app', id), { recursive: true });
    writeFileSync(
      join(dir, 'app', id, 'route.ts'),
      `export const route = { id: '${id}' } as const;`,
    );
    writeFileSync(
      join(dir, 'app', id, 'page.tsx'),
      'export default function Page() { return null; }',
    );
  };
  try {
    writeFileSync(join(dir, 'joinbud.routes.json'), JSON.stringify({ files: 'app' }));
    writeFileSync(
      join(dir, 'package.json'),
      JSON.stringify({ dependencies: { '@joinbud/router': '*' } }),
    );
    addRoute('home');
    generate();
    const entry = join(dir, 'navigate.ts');
    const code =
      "import type { NavigationTarget } from './.joinbud/routes.ts';\nexport const target: NavigationTarget = { routeId: '' };\n";
    writeFileSync(entry, code);
    const options: ts.CompilerOptions = {
      target: typescript.ScriptTarget.ES2023,
      module: typescript.ModuleKind.ESNext,
      moduleResolution: typescript.ModuleResolutionKind.Bundler,
      jsx: typescript.JsxEmit.ReactJSX,
      allowImportingTsExtensions: true,
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      types: [],
    };
    // Versions follow file contents, as an editor's file watcher reports saved changes.
    const version = (file: string) => String(Bun.hash(typescript.sys.readFile(file) ?? ''));
    const service = typescript.createLanguageService(
      {
        getCompilationSettings: () => options,
        getScriptFileNames: () => [entry],
        getScriptVersion: version,
        getScriptSnapshot: (file) => {
          const text = typescript.sys.readFile(file);
          return text === undefined ? undefined : typescript.ScriptSnapshot.fromString(text);
        },
        getCurrentDirectory: () => dir,
        getDefaultLibFileName: (settings) => typescript.getDefaultLibFilePath(settings),
        fileExists: typescript.sys.fileExists,
        readFile: typescript.sys.readFile,
        readDirectory: typescript.sys.readDirectory,
        directoryExists: typescript.sys.directoryExists,
        getDirectories: typescript.sys.getDirectories,
        realpath: typescript.sys.realpath,
      },
      typescript.createDocumentRegistry(),
    );
    const routeIds = () => {
      const position = code.indexOf("routeId: '") + "routeId: '".length;
      const completions = service.getCompletionsAtPosition(entry, position, {});
      return (completions?.entries ?? []).map((item) => item.name).sort();
    };
    // The only error is the empty ID, so the generated contract and router types resolved.
    expect(service.getSemanticDiagnostics(entry).map((d) => d.code)).toEqual([2322]);
    expect(routeIds()).toEqual(['home']);
    addRoute('about');
    generate();
    expect(readFileSync(join(dir, '.joinbud/routes.ts'), 'utf8')).toContain('"about"');
    expect(routeIds()).toEqual(['about', 'home']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30_000);
