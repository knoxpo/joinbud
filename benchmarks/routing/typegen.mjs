import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const count = 64;
const keys = Array.from({ length: count }, (_, i) => `r${String(i).padStart(2, '0')}`);
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const baseId = (key) => `file:${key}`;
const revisedId = `${baseId(keys.at(-1))}.edited`;

// Each shape has the same 64 paths and actual default-export component functions.
function setup(dir, style) {
  mkdirSync(dir, { recursive: true });
  const inputs = new Map();
  function put(path, text) {
    writeFileSync(join(dir, path), text);
    inputs.set(path, sha(text));
  }
  put(
    'package.json',
    JSON.stringify({
      name: 'routing-workload',
      type: 'module',
      private: true,
      dependencies: { '@joinbud/router': 'workspace:*' },
    }),
  );
  put(
    'joinbud.routes.json',
    JSON.stringify(style === 'explicit' ? { entry: 'routes.ts' } : { files: 'app' }),
  );
  for (const key of keys) {
    mkdirSync(join(dir, 'app', key), { recursive: true });
    put(`app/${key}/page.ts`, `export default function page(){return ${JSON.stringify(key)};}\n`);
  }
  const mutate = (edited) => {
    const id = (key) => (key === keys.at(-1) && edited ? revisedId : baseId(key));
    if (style === 'explicit') {
      const rows = keys.map(
        (key) =>
          `{id:${JSON.stringify(id(key))},path:${JSON.stringify(key)},loadComponent:()=>import("./app/${key}/page.ts").then(m=>m.default)}`,
      );
      put(
        'routes.ts',
        `import {defineRoutes} from '@joinbud/router';\nexport const routes=defineRoutes([\n${rows.join(',\n')}\n]);\n`,
      );
    } else {
      put(
        `app/${keys.at(-1)}/route.ts`,
        `export const route={id:${JSON.stringify(id(keys.at(-1)))}} as const;\n`,
      );
    }
  };
  mutate(false);
  const verify = `import {routes} from './.joinbud/routes.ts';
import {createRouteMatcher} from '@joinbud/router';
const model=createRouteMatcher(routes,{rootId:'suite'}), rows=[];
for(const r of routes) {
  const plan=await model.recognize('/'+r.path);
  rows.push([r.id,plan.get(r.id)?.params,await model.href({routeId:r.id}),(await r.loadComponent())()]);
}
console.log(JSON.stringify(rows));`;
  put('verify.mjs', verify);
  put(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        module: 'esnext',
        moduleResolution: 'bundler',
        target: 'es2023',
        noEmit: true,
        allowImportingTsExtensions: true,
        strict: true,
        skipLibCheck: true,
      },
      files: ['check.ts'],
    }),
  );
  return { mutate, inputs };
}
export function typegen({ dir, style, cli, invoke, checkTypes }) {
  const { mutate, inputs } = setup(dir, style);
  const initialInputs = Object.fromEntries(inputs);
  const output = join(dir, '.joinbud/routes.ts');
  const sample = (cmd) => {
    const start = Bun.nanoseconds();
    invoke([cli, 'routes', cmd], dir);
    return Bun.nanoseconds() - start;
  };
  const verify = (edited) => {
    const bytes = readFileSync(output);
    const generation = bytes.toString().match(/^\/\/ Saved sources SHA-256 ([0-9a-f]{64})$/m)?.[1];
    assert(generation);
    const rows = JSON.parse(invoke([process.execPath, 'verify.mjs'], dir));
    const expected = keys.map((k) => [
      k === keys.at(-1) && edited ? revisedId : baseId(k),
      {},
      `/${k}`,
      k,
    ]);
    assert.deepEqual(rows, expected);
    if (checkTypes) {
      const last = rows.at(-1)[0];
      writeFileSync(
        join(dir, 'check.ts'),
        `import type {NavigationTarget} from './.joinbud/routes.ts';\nconst target:NavigationTarget={routeId:${JSON.stringify(last)}};\n// @ts-expect-error outside the generated contract\nconst invalid:NavigationTarget={routeId:'no-such-id'};\n`,
      );
      invoke([process.execPath, '--bun', 'tsc', '-p', 'tsconfig.json'], dir);
    }
    return {
      generation,
      bytes: bytes.length,
      artifactSha256: sha(bytes),
      modelSha256: sha(JSON.stringify(rows)),
    };
  };
  const firstNs = sample('generate');
  const initial = verify(false);
  const unchangedNs = sample('generate'),
    checkNs = sample('check');
  assert.equal(sha(readFileSync(output)), initial.artifactSha256);
  mutate(true);
  const before = readFileSync(output);
  const stale = Bun.spawnSync([cli, 'routes', 'check'], { cwd: dir });
  assert.notEqual(stale.exitCode, 0);
  assert.deepEqual(readFileSync(output), before);
  const editNs = sample('generate');
  const edited = verify(true);
  assert.notEqual(edited.generation, initial.generation);
  assert.notEqual(edited.modelSha256, initial.modelSha256);
  return {
    firstNs,
    unchangedNs,
    checkNs,
    editNs,
    initial,
    edited,
    initialInputSha256: sha(JSON.stringify(initialInputs)),
    editedInputSha256: sha(JSON.stringify(Object.fromEntries(inputs))),
  };
}
