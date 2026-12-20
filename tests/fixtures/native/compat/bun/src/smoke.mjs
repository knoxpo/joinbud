import { runBunProbes } from './probes.mjs';

const evidence = (await runBunProbes()).map((result) => ({ ...result, version: Bun.version }));
console.log(
  JSON.stringify(
    {
      runtime: 'bun',
      version: Bun.version,
      modules: process.versions.modules,
      napi: process.versions.napi,
      platform: process.platform,
      arch: process.arch,
      evidence,
    },
    null,
    2,
  ),
);
