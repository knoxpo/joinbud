import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Directory of every published workspace package, by npm name without the scope. They share one
 * version and are released together. A folder without a manifest, such as `gate`, groups packages.
 * A package marked `private` is still in development and is neither released nor documented. */
export function frameworkPackages(directory: string): Map<string, string> {
  const subfolders = (parent: string) =>
    readdirSync(parent, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(parent, entry.name));
  const hasManifest = (path: string) => existsSync(join(path, 'package.json'));
  return new Map(
    subfolders(directory)
      .flatMap((path) => (hasManifest(path) ? [path] : subfolders(path).filter(hasManifest)))
      .map((path) => ({ path, ...JSON.parse(readFileSync(join(path, 'package.json'), 'utf8')) }))
      .filter((manifest) => !manifest.private)
      .map(({ name, path }): [string, string] => [name.replace('@joinbud/', ''), path])
      .sort(([a], [b]) => (a < b ? -1 : 1)),
  );
}

/** Packages that ship a command and no importable API, so the API reference skips them. */
const commandOnlyPackages = new Set(['gate-cli', 'native', 'native-server']);

/** Native packages with a typed main entry. The CLI and server packages have guides, not exports,
 * and the renderer's worker and JSX runtime subpaths are host plumbing. */
export const documentedNativePackages = [
  'native-api',
  'native-compat',
  'native-joinbud',
  'native-react',
  'native-types',
  'native-vite',
];

/** Directories of the packages whose exports the API reference documents: every released one with
 * an API. */
export function documentedPackages(directory: string): Map<string, string> {
  return new Map(
    [...frameworkPackages(directory)].filter(([name]) => !commandOnlyPackages.has(name)),
  );
}
