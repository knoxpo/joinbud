import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import ts from 'typescript-api';
import {
  documentedNativePackages,
  documentedPackageNames,
} from '../../../scripts/framework-packages';

export const docsDir = resolve(import.meta.dir, '..');
export const root = resolve(docsDir, '../..');
/** Type-checks sources with `@decorator` functions through the project's own tsc. */
export const decoratorsCli = join(root, 'packages/decorators/dist/cli.js');
/** Lowers `@decorator` functions in modules that `bun` runs. */
export const decoratorsPreload = join(root, 'packages/decorators/dist/register.js');
export const standaloneExamples = readdirSync(join(docsDir, 'examples'))
  .filter((name) => /\.tsx?$/.test(name))
  .sort()
  .map((name) => join(docsDir, 'examples', name));

/** URL slug of a standalone example file. */
export const exampleFileSlug = (path: string) => basename(path).replace(/\.tsx?$/, '');

/** Contextual examples are compiled by their app and run through the indicated host test. */
export const contextualExamples = new Map([
  [
    join(root, 'apps/invoice/src/Editor.tsx'),
    {
      slug: 'invoice-controls',
      summary:
        'Edit and validate route-owned invoice fields in React. Exercise this complete component with bun run test:forms.',
    },
  ],
]);
export const examplePaths = [...standaloneExamples, ...contextualExamples.keys()];
/** Each public framework subpath contributes its declaration surface. */
export function entryPoints(packages = join(root, 'packages')) {
  const entries = new Map<string, string>();
  for (const name of documentedPackageNames(packages)) {
    const pkgDir = join(packages, name);
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    if (!pkg.exports) throw new Error(`Missing public entry point for ${pkg.name}`);
    const paths =
      typeof pkg.exports === 'string' ||
      !Object.keys(pkg.exports).some((key) => key.startsWith('.'))
        ? { '.': pkg.exports }
        : pkg.exports;
    for (const [key, target] of Object.entries(paths)) {
      const asset = typeof target === 'string' ? target : (target as { default?: string }).default;
      if (key.endsWith('.css') && asset?.endsWith('.css')) continue;
      if (documentedNativePackages.includes(name) && key !== '.') continue;
      // A manifest or a CommonJS tool entry (such as a tsserver plugin) declares no API.
      if (typeof target === 'string' && /\.(json|cjs)$/.test(target)) continue;
      const path = typeof target === 'string' ? target : (target as { types?: string }).types;
      if (!path || key.includes('*'))
        throw new Error(`Unresolved public export: ${pkg.name} ${key}`);
      // A side-effect entry, such as a preload, has nothing to document.
      const declared = join(pkgDir, path);
      const sideEffectOnly = /^\s*export \{\};\s*(\/\/# sourceMappingURL=\S+\s*)?$/;
      if (existsSync(declared) && sideEffectOnly.test(readFileSync(declared, 'utf8'))) continue;
      entries.set(pkg.name + key.slice(1), declared);
    }
  }
  return entries;
}

/** Use the compiler's package resolver for examples, including type-only and aliased imports. */
export function createProgram(paths: string[]) {
  return ts.createProgram(paths, {
    target: ts.ScriptTarget.ES2023,
    jsx: ts.JsxEmit.ReactJSX,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    strict: true,
    skipLibCheck: true,
    noEmit: true,
  });
}
