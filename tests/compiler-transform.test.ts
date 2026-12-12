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
      "function A(local:()=>number){'use joinbud';const x=local();return <b>{x}</b>}",
    ]) {
      await expect(
        host.transform(
          src(
            "import {signal as local,computed} from '@joinbud/signals';" + declaration,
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
      'di.ts#shared': 'retain',
      'di.ts#target': 'retain',
    });
    expect(r.edits).toHaveLength(1);
    expect(source.slice(r.edits[0].start, r.edits[0].start + 14)).toBe("key('private')");
  } finally {
    host.close();
  }
});
