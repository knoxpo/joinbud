import { afterAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { applyEdits } from '../packages/bun/src/transform.ts';
import { createCompilerHost } from '../packages/compiler/src/index';

// One React for the components and the renderer.
const fromReact = createRequire(resolve('packages/react/package.json'));
const modules: Record<string, string> = {
  react: fromReact.resolve('react'),
  '@joinbud/react': resolve('packages/react/src/index.tsx'),
  '@joinbud/signals': resolve('packages/signals/src/index.ts'),
};
const { createElement } = await import(modules.react);
// packages/react has no react-dom; packages/workspace links the same React build with one.
const { renderToString } = await import(
  createRequire(resolve('packages/workspace/package.json')).resolve('react-dom/server')
);

// Inside packages/workspace so the automatic JSX runtime resolves to the same React.
mkdirSync(resolve('packages/workspace/.cache'), { recursive: true });
const dir = mkdtempSync(resolve('packages/workspace/.cache/aot-components-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
let file = 0;
async function load(code: string) {
  const path = join(dir, `view${++file}.tsx`);
  writeFileSync(
    path,
    code.replace(/from '([^']+)'/g, (whole, name: string) =>
      modules[name] ? `from '${modules[name]}'` : whole,
    ),
  );
  return (await import(path)).View;
}
const html = (View: unknown, props: object) =>
  (renderToString(createElement(View, props)) as string).replaceAll('<!-- -->', '');

const imports = "import {signal,computed} from '@joinbud/signals';";
// Bodies after the directive. A3 adds everything after the hook bindings: more locals, early
// returns, branches and loops.
const bodies = [
  'const n=signal(2);const twice=computed(()=>n()*2);return <b>{twice()}</b>;',
  'const items=signal(["a","b","c"]);return <ul>{items().map(i=><li key={i}>{i}</li>)}</ul>;',
  'const n=signal(3);const label=p.prefix+":"+n();return <i>{label}</i>;',
  'const n=signal(0);if(p.empty)return <em>none</em>;return <b>{n()}</b>;',
  'const items=signal([1,2,3]);const out=[];for(const i of items()){if(i%2)out.push(<li key={i}>{i*10}</li>)}return <ol>{out}</ol>;',
  'const n=signal(1);const {prefix,empty}=p;switch(prefix){case "x":return <u>{n()}</u>;default:return <s>{empty?"e":n()+1}</s>}',
];

test('transformed components render what the same code renders without the compiler', async () => {
  const host = createCompilerHost();
  try {
    let revision = 0;
    for (const body of bodies) {
      const plain = `${imports}export function View(p:any){${body}}`;
      const marked = `${imports}export function View(p:any){'use joinbud';${body}}`;
      const result = await host.transform({
        source: marked,
        sourceRevision: ++revision,
        sourceId: 'view.tsx',
        environment: 'client',
        buildGeneration: host.beginBuild(),
      });
      expect(
        result.edits.some((e) => e.text.includes('useRenderValue')),
        body,
      ).toBe(true);
      const compiled = await load(applyEdits(marked, result.edits));
      const reference = await load(plain);
      for (const props of [
        { prefix: 'x', empty: false },
        { prefix: 'y', empty: true },
      ])
        expect(html(compiled, props), body).toBe(html(reference, props));
    }
  } finally {
    host.close();
  }
});

test('hooks after the render starts and hoisted helpers stay rejected', async () => {
  const host = createCompilerHost();
  try {
    let revision = 0;
    for (const body of [
      'const s=signal(1);if(p.x)return null;const t=signal(2);return <b>{s()+t()}</b>;',
      'const s=signal(1);const label="n";const t=computed(()=>s());return <b>{t()}</b>;',
      'const s=signal(1);function f(){return s()}return <b>{f()}</b>;',
      'const s=signal(1);var v=s();return <b>{v}</b>;',
      'const s=signal(1);for(const i of [1]){signal(i)}return <b>{s()}</b>;',
    ])
      await expect(
        host.transform({
          source: `${imports}export function View(p:any){'use joinbud';${body}}`,
          sourceRevision: ++revision,
          sourceId: 'view.tsx',
          environment: 'client',
          buildGeneration: host.beginBuild(),
        }),
        body,
      ).rejects.toThrow('JB-REACT-001');
  } finally {
    host.close();
  }
});
