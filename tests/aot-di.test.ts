import { expect, test } from 'bun:test';
import { createCompilerHost } from '../packages/compiler/src/index';
import * as di from '../packages/di/src/index.ts';

// Declarations shared by every fixture. `one` and `svc` are single, `many` is multi.
const declarations = `const one=token('one'); const many=token('many',{multi:true});
const svc=service(()=>1,{name:'svc'});`;
const source = (providers: string) =>
  `import {token,service,override,createInjector} from '@joinbud/di';
${declarations}
export const injector=createInjector({providers:[${providers}]});`;

// The same provider list at run time (JIT): does createInjector throw, and with what message?
function runtime(providers: string): string | null {
  const run = new Function(
    'token',
    'service',
    'override',
    'createInjector',
    `${declarations} createInjector({providers:[${providers}]});`,
  );
  try {
    run(di.token, di.service, di.override, di.createInjector);
    return null;
  } catch (error) {
    return (error as Error).message;
  }
}

const fixtures: { providers: string; code: string | null }[] = [
  { providers: 'svc', code: null },
  { providers: '{provide:one,useValue:1}, override({provide:one,useValue:2})', code: null },
  {
    providers: '{provide:many,useValue:1,multi:true}, {provide:many,useValue:2,multi:true}',
    code: null,
  },
  { providers: 'svc, override({provide:svc,useValue:2})', code: null },
  { providers: 'svc, svc', code: 'JB-DI-003' },
  { providers: '{provide:one,useValue:1}, {provide:one,useValue:2}', code: 'JB-DI-003' },
  { providers: 'override({provide:one,useValue:1}), {provide:one,useValue:2}', code: 'JB-DI-003' },
  { providers: '{provide:many,useValue:1}', code: 'JB-DI-004' },
  { providers: '{provide:one,useValue:1,multi:true}', code: 'JB-DI-004' },
  { providers: '{provide:svc,useValue:1,multi:true}', code: 'JB-DI-004' },
  { providers: 'override({provide:many,useValue:1,multi:true})', code: 'JB-DI-004' },
];

test('build-time provider conflicts match what createInjector throws at run time', async () => {
  const host = createCompilerHost();
  try {
    let revision = 0;
    for (const { providers, code } of fixtures) {
      const thrown = runtime(providers);
      expect(thrown === null, providers).toBe(code === null);
      const built = host.transform({
        source: source(providers),
        sourceRevision: ++revision,
        sourceId: 'providers.ts',
        environment: 'client',
        buildGeneration: host.beginBuild(),
      });
      if (code === null) await expect(built, providers).resolves.toBeDefined();
      else await expect(built, providers).rejects.toThrow(code);
    }
  } finally {
    host.close();
  }
});

test('entries the compiler cannot read stay with the run-time check', async () => {
  const host = createCompilerHost();
  try {
    // A spread and a computed multi flag both still fail at run time; the build leaves them.
    for (const [i, providers] of [
      '...[svc], svc',
      '{provide:one,useValue:1,multi:Boolean(1)}',
    ].entries()) {
      expect(runtime(providers)).not.toBeNull();
      await expect(
        host.transform({
          source: source(providers),
          sourceRevision: i + 1,
          sourceId: 'providers.ts',
          environment: 'client',
          buildGeneration: host.beginBuild(),
        }),
      ).resolves.toBeDefined();
    }
  } finally {
    host.close();
  }
});
