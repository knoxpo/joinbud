import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** Every published workspace package. They share one version and are released together. */
export function frameworkPackageNames(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => existsSync(join(directory, name, 'package.json')))
    .sort();
}

/** Packages that ship a command and no importable API, so the API reference skips them. */
const commandOnlyPackages = new Set(['native', 'native-server']);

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

/** Packages whose exports the API reference documents. */
export function documentedPackageNames(directory: string): string[] {
  return frameworkPackageNames(directory).filter((name) => !commandOnlyPackages.has(name));
}
