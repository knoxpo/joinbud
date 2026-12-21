import { expect, test } from 'bun:test';
import { createCompilerHost } from '../packages/compiler/src/index';

test('native transform rejects unsupported hooks, props in a computed capture and stale revisions; caches only exact environments', async () => {
  const host = createCompilerHost();
  try {
    let buildGeneration = host.beginBuild();
    const src = (
      source: string,
      sourceRevision: number,
      environment: 'ssr' | 'client' = 'client',
    ) => ({ source, sourceRevision, sourceId: 'view.tsx', environment, buildGeneration });
    const source =
      "import {signal as local,computed} from '@joinbud/signals'; export function View(){'use joinbud';const n=local(1); const twice=computed(()=>n()*2);return <b>{twice()}</b>}";
    const first = await host.transform(src(source, 1));
    expect(first.cached).toBe(false);
    expect(first.edits.some((e) => e.text.includes('useState'))).toBe(true);
    expect((await host.transform(src(source, 1))).cached).toBe(true);
    expect((await host.transform(src(source, 1, 'ssr'))).cached).toBe(false);
    let version = 1;
    for (const declaration of [
      "function A(flag:boolean){'use joinbud';if(flag)return null;const s=local(1);return <b>{s()}</b>}",
      "function A(p:number){'use joinbud';const s=computed(()=>p*2);return <b>{s()}</b>}",
      "const A=()=>{'use joinbud';return <b/>}",
      "function A(){'use joinbud';return <b>{local(1)()}</b>}",
      "function A(){'use joinbud';const s=local(1);function f(){return s()}return <b>{f()}</b>}",
      "function A(){'use joinbud';for(let i=0;i<2;i++){local(1)}return <b/>}",
      "function A(flag:boolean){'use joinbud';flag&&local(1);return <b/>}",
    ]) {
      await expect(
        host.transform(
          src(
            `import {signal as local,computed} from '@joinbud/signals';${declaration}`,
            ++version,
          ),
        ),
      ).rejects.toThrow('JB-REACT-001');
    }
    const abandoned = host.transform(src(source, ++version));
    buildGeneration = host.beginBuild();
    await expect(abandoned).rejects.toThrow('Obsolete');
    expect((await host.transform(src(source, 1))).cached).toBe(false);
  } finally {
    host.close();
  }
});
test('DI annotations preserve observable arguments, shadowed imports, escaped services and ordinary runtime overrides', async () => {
  const host = createCompilerHost();
  try {
    const source = `import {token as key,service,override} from '@joinbud/di';
const removed=key('private'); const sideEffect=key(window.location.href);
export const shared=service(()=>2,{name:'exported'});
const target=key('runtime');const plan=override({provide:target,useValue:3});
function other(key:()=>any){const local=key();return local}
export {plan};`;
    const r = await host.transform({
      source,
      sourceRevision: 1,
      environment: 'client',
      buildGeneration: host.beginBuild(),
      sourceId: 'di.ts',
    });
    expect(Object.fromEntries(r.providers.map((p) => [p.key, p.action]))).toEqual({
      'di.ts#removed': 'pure-descriptor',
      'di.ts#sideEffect': 'retain',
      // Creating a descriptor does nothing, whoever refers to it; the bundler decides.
      'di.ts#shared': 'pure-descriptor',
      'di.ts#target': 'pure-descriptor',
    });
    expect(r.edits).toHaveLength(3);
    expect(source.slice(r.edits[0].start, r.edits[0].start + 14)).toBe("key('private')");
  } finally {
    host.close();
  }
});

test('A-31: unreachable members of a private service are blanked; every counterexample is retained', async () => {
  const host = createCompilerHost();
  try {
    const run = async (body: string) => {
      const source = `import {inject,service} from '@joinbud/di';\n${body}`;
      const r = await host.transform({
        source,
        sourceRevision: 1,
        environment: 'client',
        buildGeneration: host.beginBuild(),
        sourceId: 's.ts',
      });
      let out = source;
      for (const e of [...r.edits].sort((a, b) => b.start - a.start))
        out = out.slice(0, e.start) + e.text + out.slice(e.end);
      const members = r.providers.filter((p) => p.key.includes('#S.'));
      return { out, members: Object.fromEntries(members.map((p) => [p.key, p.action])) };
    };
    const S =
      "const S=service(()=>({total:(n:number)=>n*2,average(v:number[]){return v.length},label:'x',made:Date.now()}),{name:'s',providedIn:'root'});";

    // Proven: direct access, a local used only for members, and a destructuring.
    const proven = await run(
      `${S}\nexport const a=()=>inject(S).total(1);\nexport function b(){const s=inject(S);return s.label}`,
    );
    expect(proven.members).toEqual({
      's.ts#S.average': 'prune-member',
      // Not inert: calling Date.now() is kept even though nothing reads the member.
      's.ts#S.made': 'retain',
    });
    expect(proven.out).toContain('average: void 0');
    expect(proven.out).toContain('total:(n:number)=>n*2');
    expect(proven.out).toContain('made:Date.now()');
    expect(
      (await run(`${S}\nexport const a=()=>{const {average}=inject(S);return average}`)).out,
    ).toContain('total: void 0');

    // Counterexamples: each keeps the whole object and names the reason.
    for (const [body, reason] of [
      [`${S}\nexport const a=()=>inject(S);`, 'escapes'],
      [`${S}\nexport const a=()=>{const s=inject(S);return Object.keys(s)}`, 'escapes'],
      [`${S}\nexport const a=(k:string)=>(inject(S) as any)[k];`, 'escapes'],
      [`${S}\nexport const a=()=>{const {...rest}=inject(S);return rest}`, 'escapes'],
      [`${S}\nexport {S};\nexport const a=()=>inject(S).total(1);`, 'outside inject'],
      [`${S}\nexport const a=()=>[S,inject(S).total(1)];`, 'outside inject'],
      [
        "const S=service(()=>({get total(){return 1},other:()=>2}),{name:'s'});\nexport const a=()=>inject(S).total;",
        'getters',
      ],
      [
        "const base={};const S=service(()=>({...base,other:()=>2}),{name:'s'});\nexport const a=()=>inject(S).other;",
        'getters',
      ],
      [
        "const S=service(()=>({total(){return this.other()},other:()=>2}),{name:'s'});\nexport const a=()=>inject(S).total();",
        'through this',
      ],
      [
        "const S=service(()=>{const o={total:()=>1,other:()=>2};return o},{name:'s'});\nexport const a=()=>inject(S).total();",
        'single object literal',
      ],
    ] as const) {
      const r = await host.transform({
        source: `import {inject,service} from '@joinbud/di';\n${body}`,
        sourceRevision: 1,
        environment: 'client',
        buildGeneration: host.beginBuild(),
        sourceId: 's.ts',
      });
      expect(r.edits.filter((e) => e.text.includes('void 0'))).toEqual([]);
      expect(r.providers.find((p) => p.key === 's.ts#S.*')?.reason).toContain(reason);
    }
  } finally {
    host.close();
  }
});

test('Vite queues an import frontier beyond the configured native concurrency limit', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { resolve, join } = await import('node:path');
  const fixture = resolve(import.meta.dir, '../apps/compiled-routes/.cache');
  mkdirSync(fixture, { recursive: true });
  const root = mkdtempSync(join(fixture, 'admission-'));
  try {
    writeFileSync(
      join(root, 'vite.config.mts'),
      "import {joinbud} from '@joinbud/vite';export default {plugins:[joinbud({transforms:true,compiler:{maxPending:1}})],build:{ssr:'main.ts'}};",
    );
    const sources = Array.from({ length: 12 }, (_, i) => {
      writeFileSync(join(root, `leaf${i}.ts`), `export const value=${i};`);
      return `import {value as v${i}} from './leaf${i}';`;
    });
    writeFileSync(
      join(root, 'main.ts'),
      `${sources.join('\n')}\nexport const sum=${sources.map((_, i) => `v${i}`).join('+')};`,
    );
    const build = Bun.spawnSync(['bun', '--bun', 'vite', 'build'], { cwd: root });
    expect(build.exitCode, build.stderr.toString()).toBe(0);
    expect((await import(join(root, 'dist/main.js'))).sum).toBe(66);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
