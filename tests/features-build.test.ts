import { afterAll, describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { build } from 'vite';
import {
  checkStaticOutput,
  type StaticBundle,
  type StaticValues,
  staticConflicts,
  staticDefines,
  staticFeatures,
} from '../packages/features/src/build';
import type * as Entry from './fixtures/features/entry';
import { manifest } from './fixtures/features/manifest';

// A-14: an implementation excluded by the build is in no emitted file. Every case runs a real
// bundler and inspects or runs its real output.
const root = resolve(import.meta.dirname, 'fixtures/features');
type Values = Required<StaticValues<typeof manifest.features>>;
type Fixed = Pick<Values, 'app.home' | 'app.new'>;
const classic: Fixed = { 'app.home': 'classic', 'app.new': false };
const modern: Fixed = { 'app.home': 'modern', 'app.new': true };

interface Settings {
  readonly minify: boolean;
  readonly sourcemap: boolean | 'inline';
}
interface Output {
  /** Emitted files by name, source maps included. */
  readonly files: ReadonlyMap<string, string>;
  /** Names of the modules in the chunks, where the bundler tells. */
  readonly modules?: readonly string[];
}

const bundlers = {
  async vite(entry: string, values: Fixed, { minify, sourcemap }: Settings): Promise<Output> {
    const result = await build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [staticFeatures(manifest, values)],
      build: {
        write: false,
        minify,
        sourcemap,
        // Its polyfill needs a document, and the output runs in Bun.
        modulePreload: false,
        rolldownOptions: { input: join(root, entry), preserveEntrySignatures: 'strict' },
      },
    });
    const files = (Array.isArray(result) ? result : [result]).flatMap((one) =>
      'output' in one ? one.output : [],
    );
    return {
      files: new Map(
        files.map((file) => [
          file.fileName,
          file.type === 'chunk' ? file.code : String(file.source),
        ]),
      ),
      modules: files.flatMap((file) =>
        file.type === 'chunk' ? Object.keys(file.modules).map((id) => basename(id)) : [],
      ),
    };
  },
  async bun(entry: string, values: Fixed, { minify, sourcemap }: Settings): Promise<Output> {
    const result = await Bun.build({
      root,
      entrypoints: [join(root, entry)],
      define: staticDefines(manifest, values),
      splitting: true,
      minify,
      sourcemap: sourcemap === true ? 'linked' : sourcemap === 'inline' ? 'inline' : 'none',
    });
    const files = new Map<string, string>();
    for (const output of result.outputs) {
      const code = await output.text();
      if (output.kind !== 'sourcemap') checkStaticOutput(output.path, code);
      files.set(output.path, code);
    }
    return { files };
  },
};

const scratch = mkdtempSync(join(tmpdir(), 'features-build-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

/** Write the output and import its entry. */
async function start({ files }: Output): Promise<typeof Entry> {
  const directory = mkdtempSync(join(scratch, 'out-'));
  for (const [name, code] of files) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });
    writeFileSync(join(directory, name), code);
  }
  const entry = [...files.keys()].find((name) => /entry[^/]*\.js$/.test(name));
  return import(join(directory, entry as string));
}

const envelope = {
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'default',
} as const;
/** Arguments of the fixture's `run`: policy of the project, of the tenant, and preferences. */
const situation = (
  project: object,
  tenant: object = {},
  preferences?: { readonly [key: string]: string },
): Parameters<typeof Entry.run> => [
  { ...envelope, features: project },
  { ...envelope, tenantId: 't-1', features: tenant },
  preferences,
];
const enforced = situation({ 'app.home': { enforce: 'modern' }, 'app.new': { assign: true } });
const denied = situation({}, { 'app.home': { deny: true } });
const killed = situation({ 'app.home': { killSwitch: true }, 'app.new': { killSwitch: true } });
const situations = [
  situation({}),
  enforced,
  situation({ 'app.home': { enforce: 'classic' }, 'app.new': { assign: false } }),
  situation({}, { 'app.home': { assign: 'modern' } }),
  situation({ 'app.search': { assign: 'full' } }, {}, { 'app.home': 'modern' }),
  [],
  denied,
  killed,
] satisfies Parameters<typeof Entry.run>[];

/** Decisions of the fixture without a bundler, where the constants are ordinary objects. */
async function unbuilt(values: Fixed) {
  const host = globalThis as { __FEATURE__?: unknown };
  host.__FEATURE__ = { app: { home: values['app.home'], new: values['app.new'] } };
  try {
    const { run } = await import('./fixtures/features/entry');
    const results = [];
    for (const situation of situations) results.push(await run(...situation));
    return results;
  } finally {
    delete host.__FEATURE__;
  }
}

for (const [name, bundle] of Object.entries(bundlers))
  describe(name, () => {
    for (const settings of [
      { minify: true, sourcemap: false },
      { minify: true, sourcemap: true },
      { minify: false, sourcemap: true },
      { minify: false, sourcemap: 'inline' },
    ] as const) {
      const how = JSON.stringify(settings);

      test(`an excluded implementation is in no file, source maps included ${how}`, async () => {
        const { files, modules } = await bundle('entry.ts', classic, settings);
        const all = [...files.values()].join('\n');
        expect(all).not.toContain('implementation:modern');
        expect(all).not.toContain('implementation:exporter');
        expect([...files.keys()].filter((file) => /modern|exporter/.test(file))).toEqual([]);
        // The selected one, both of the runtime feature, and the module imported for its effect.
        for (const kept of ['classic', 'search-basic', 'search-full'])
          expect(all).toContain(`implementation:${kept}`);
        expect(all).toContain('side-effect:register');
        if (modules) {
          expect(modules).not.toContain('modern.ts');
          expect(modules).not.toContain('exporter.ts');
          expect(modules).toContain('classic.ts');
          expect(modules).toContain('register.ts');
        }
        const maps = [...files.keys()].filter((file) => file.endsWith('.map'));
        expect(maps.length > 0).toBe(settings.sourcemap === true);
      });

      test(`the other values keep the implementation ${how}`, async () => {
        const { files, modules } = await bundle('entry.ts', modern, settings);
        const all = [...files.values()].join('\n');
        expect(all).toContain('implementation:modern');
        expect(all).toContain('implementation:exporter');
        if (modules) expect(modules).toContain('modern.ts');
      });
    }

    for (const values of [classic, modern])
      test(`the bundle decides like the unbuilt engine, ${values['app.home']}`, async () => {
        const expected = await unbuilt(values);
        const { run } = await start(
          await bundle('entry.ts', values, { minify: true, sourcemap: false }),
        );
        const results = [];
        for (const situation of situations) results.push(await run(...situation));
        expect(results).toEqual(expected);
        const home = values['app.home'];
        const pinned = [home, 'static', `implementation:${home}`];
        const unavailable = (reason: string) => ['unavailable', reason, 'implementation:classic'];
        expect(
          results.map(([{ name, reason, implementation }]) => [name, reason, implementation]),
        ).toEqual([
          ...Array(5).fill(pinned),
          unavailable('not-ready'),
          unavailable('tenant-denied'),
          unavailable('kill-switch'),
        ]);
        expect(results[4][2].implementation).toBe('implementation:search-full');
      });

    test('the comparison with the excluded value works too', async () => {
      for (const minify of [true, false])
        for (const values of [classic, modern]) {
          const { files } = await bundle('positive-form.ts', values, { minify, sourcemap: false });
          expect([...files.values()].join('\n').includes('implementation:modern')).toBe(
            values === modern,
          );
        }
    });

    test('unknown and computed keys fail and name the chunk', async () => {
      for (const minify of [true, false]) {
        const settings = { minify, sourcemap: false } as const;
        await expect(bundle('unknown-key.ts', classic, settings)).rejects.toThrow(
          /"__FEATURE__\.app\.typo" is left in \S*unknown-key\S*\.js/,
        );
        await expect(bundle('computed-key.ts', classic, settings)).rejects.toThrow(
          /"__FEATURE__\.app" is left in \S*computed-key\S*\.js/,
        );
      }
    });
  });

test('vite: an unknown key in a worker fails too', async () => {
  await expect(
    bundlers.vite('unknown-worker.ts', classic, { minify: true, sourcemap: false }),
  ).rejects.toThrow(/"__FEATURE__\.app\.typo" is left in \S*worker\S*\.js/);
});

test('vite: a worker leaves the excluded implementation out', async () => {
  const settings = { minify: true, sourcemap: false } as const;
  for (const values of [classic, modern]) {
    const { files } = await bundlers.vite('known-worker.ts', values, settings);
    expect([...files.keys()].some((file) => file.includes('panel-worker'))).toBe(true);
    expect([...files.values()].join('\n').includes('implementation:modern')).toBe(
      values === modern,
    );
  }
});

test('vite: code that a later plugin adds is checked too', async () => {
  const late = {
    name: 'late',
    generateBundle(_: unknown, bundle: StaticBundle) {
      for (const output of Object.values(bundle))
        if (output.type === 'chunk') Object.assign(output, { code: '__FEATURE__.app.late' });
    },
  };
  await expect(
    build({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [staticFeatures(manifest, classic), late],
      build: { write: false, rolldownOptions: { input: join(root, 'panel.ts') } },
    }),
  ).rejects.toThrow('"__FEATURE__.app.late" is left in');
});

test('policy that names an excluded implementation is found', () => {
  const paths = (config: unknown) =>
    staticConflicts(manifest, classic, config as never).map(({ path }) => path);
  expect(paths(enforced[0])).toEqual(['features.app.home.enforce', 'features.app.new.assign']);
  expect(paths(denied[1])).toEqual([]);
  expect(paths(killed[0])).toEqual([]);
});

test('no other entry of the package loads the build module', async () => {
  const source = resolve(import.meta.dirname, '../packages/features/src');
  const { exports } = await Bun.file(join(source, '../package.json')).json();
  const names = Object.keys(exports).map((name) => (name === '.' ? 'index' : name.slice(2)));
  expect(names).toContain('build');
  const loads = async (entries: string[]) => {
    const seen: string[] = [];
    await build({
      root: source,
      configFile: false,
      logLevel: 'silent',
      plugins: [{ name: 'seen', moduleParsed: ({ id }) => void seen.push(basename(id)) }],
      build: {
        write: false,
        rolldownOptions: { input: entries.map((name) => join(source, `${name}.ts`)) },
      },
    });
    return seen.includes('build.ts');
  };
  expect(await loads(names.filter((name) => name !== 'build'))).toBe(false);
  expect(await loads(['build'])).toBe(true);
});
