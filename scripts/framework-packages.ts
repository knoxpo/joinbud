import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/** The desktop preview ships from the workspace on its own release track. */
export function frameworkPackageNames(directory: string): string[] {
  return readdirSync(directory)
    .filter((name) => name !== 'native' && !name.startsWith('native-'))
    .filter((name) => existsSync(join(directory, name, 'package.json')))
    .sort();
}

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

/** Framework packages plus the native packages that the API reference covers. */
export function documentedPackageNames(directory: string): string[] {
  return [
    ...frameworkPackageNames(directory),
    ...documentedNativePackages.filter((name) => existsSync(join(directory, name, 'package.json'))),
  ].sort();
}
