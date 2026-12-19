import { readFileSync } from 'node:fs';
import { createRequire, isBuiltin } from 'node:module';
import { dirname, join } from 'node:path';
import { runProbes } from './probes.mjs';

const require = createRequire(import.meta.url);
const name = '@tailwindcss/oxide-darwin-arm64';
const addon = require.resolve(name);
if (!addon.endsWith('.node')) throw new Error(`Expected a native binary, resolved ${addon}`);
const { Scanner } = require(name);
const results = await runProbes(Scanner);
const evidence = results.map((result) => {
  if (isBuiltin(result.name)) return { ...result, version: process.versions.node };
  let path = dirname(require.resolve(result.name));
  while (path !== dirname(path)) {
    try {
      const manifest = JSON.parse(readFileSync(join(path, 'package.json'), 'utf8'));
      if (manifest.name === result.name && manifest.version) {
        return { ...result, version: manifest.version, license: manifest.license };
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    path = dirname(path);
  }
  throw new Error(`Cannot verify fixture package version: ${result.name}`);
});

console.log(
  JSON.stringify(
    {
      runtime: 'node',
      version: process.versions.node,
      modules: process.versions.modules,
      napi: process.versions.napi,
      sqlite: process.versions.sqlite,
      platform: process.platform,
      arch: process.arch,
      evidence,
    },
    null,
    2,
  ),
);
