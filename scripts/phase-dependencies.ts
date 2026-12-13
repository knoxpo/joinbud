import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

interface Manifest {
  name: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
}

// A-95: editor protocol and host-adapter packages belong to editors/*, never to app runtimes.
const tools =
  /^(?:@biomejs\/|@shikijs\/|@microsoft\/tsdoc$|fumadocs-|shiki$|typedoc$|typescript(?:-api)?$|vite$|@vitejs\/|@joinbud\/(?:compiler|vite|devtools|editor|lsp|.*compute)|@webassemblyjs\/|@wasmer\/|wasm-bindgen|vscode(?:-|$)|@vscode\/|vscode-languageserver|@zed-industries\/|zed_extension_api$|joinbud-(?:editor|zed|lsp)$)/;

function manifestPath(name: string, from: string): string | undefined {
  const require = createRequire(from);
  for (const directory of require.resolve.paths(name) ?? []) {
    const file = join(directory, name, 'package.json');
    if (existsSync(file)) return file;
  }
}

export function inspectRuntimeDependencies(roots: string[]) {
  const visited = new Set<string>();
  const names = new Set<string>();
  function visit(file: string) {
    if (visited.has(file)) return;
    visited.add(file);
    const manifest: Manifest = JSON.parse(readFileSync(file, 'utf8'));
    names.add(manifest.name);
    const required = Object.keys({
      ...manifest.dependencies,
      ...manifest.optionalDependencies,
      ...manifest.peerDependencies,
    });
    for (const dep of required) {
      if (tools.test(dep))
        throw new Error(`Unexpected tooling/compute dependency in ${manifest.name}: ${dep}`);
      const target = manifestPath(dep, file);
      if (target) visit(realpathSync(target));
      else if (
        !manifest.optionalDependencies?.[dep] &&
        !manifest.peerDependenciesMeta?.[dep]?.optional
      )
        throw new Error(`Missing runtime dependency ${dep} from ${manifest.name}`);
    }
  }
  for (const root of roots) visit(resolve(root));
  return [...names].sort();
}
