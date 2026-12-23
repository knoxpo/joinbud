import { afterAll, beforeEach, describe, expect, test } from 'bun:test';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'gate-cli-'));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// FEATURES_CLI=dist runs the same tests against the built files under Node.
const command =
  process.env.FEATURES_CLI === 'dist'
    ? ['node', join(import.meta.dir, '../dist/cli.js')]
    : [process.execPath, join(import.meta.dir, 'cli.ts')];

let directory = '';
let next = 0;
beforeEach(() => {
  directory = join(root, String(next++));
  mkdirSync(directory);
  write('manifest.json', manifest);
});

const path = (name: string) => join(directory, name);
const write = (name: string, value: unknown) =>
  writeFileSync(path(name), typeof value === 'string' ? value : JSON.stringify(value));
const read = (name: string) => JSON.parse(readFileSync(path(name), 'utf8'));

async function cli(args: string[], preload?: string, env: Record<string, string> = {}) {
  const [runtime, script] = command;
  const child = Bun.spawn([runtime, ...(preload ? ['--import', preload] : []), script, ...args], {
    cwd: directory,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  const [out, err, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { out, err, code };
}
async function json(...args: string[]) {
  const { out, err, code } = await cli([...args, '--json']);
  return { code, value: JSON.parse(code ? err : out), silent: (code ? out : err) === '' };
}

const manifest = {
  schemaVersion: 1,
  id: 'shop-1',
  attributes: { plan: 'string' },
  features: {
    export: { kind: 'boolean', default: false, safeDefault: false, owner: 'data', reviewAtMs: 50 },
    home: {
      kind: 'variant',
      variants: ['classic', 'modern'],
      default: 'classic',
      safeDefault: 'classic',
    },
  },
};
const config = (features: object = {}, more: object = {}) => ({
  schemaVersion: 1,
  revision: 1,
  project: 'shop',
  environment: 'production',
  manifestId: 'shop-1',
  features,
  ...more,
});
const secret = 'do-not-print-me';
const context = { environment: 'production', subjectId: secret, attributes: { plan: 'pro' } };
const publish = (draft: string, expected: number, ...more: string[]) =>
  json('publish', 'manifest.json', draft, '--to', 'live.json', '--expect', `${expected}`, ...more);
const rollback = (to: number, expected: number) =>
  json(
    'rollback',
    'manifest.json',
    'live.json',
    '--to-revision',
    `${to}`,
    '--expect',
    `${expected}`,
  );

describe('reading commands', () => {
  test('wrong usage exits with 2 and explains itself on stderr', async () => {
    for (const args of [
      [],
      ['constructor'],
      ['validate', 'manifest.json'],
      ['doctor', 'extra'],
      ['generate', 'manifest.json', '--unknown'],
      ['generate', 'manifest.json', '--now', '1'],
      ['explain', 'manifest.json', 'c.json', 'export'],
      ['stale', 'manifest.json', '--now', '1e3'],
      ['stale', 'manifest.json', '--now', '9007199254740992'],
      ['generate', 'manifest.yaml'],
      ['publish', 'manifest.json', 'c.json', '--to', 'live.json'],
      ['rollback', 'manifest.json', 'live.json', '--to-revision', '2', '--expect', '2'],
    ]) {
      const { code, out, err } = await cli(args);
      expect([args, code, out]).toEqual([args, 2, '']);
      expect(err).not.toBe('');
    }
    expect((await cli(['--help'])).code).toBe(0);
  });

  test('validate accepts a valid file and names the problems of an invalid one', async () => {
    write('good.json', config({ export: { assign: true } }));
    write('bad.json', config({ export: { assign: secret }, other: {} }));
    expect(await json('validate', 'manifest.json', 'good.json')).toEqual({
      code: 0,
      silent: true,
      value: { ok: true, project: 'shop', environment: 'production', revision: 1 },
    });
    const bad = await json('validate', 'manifest.json', 'bad.json');
    expect(bad).toMatchObject({ code: 1, silent: true });
    expect(bad.value.issues).toEqual([
      { path: 'features.export.assign', code: 'invalid-value' },
      { path: 'features.other', code: 'unknown-feature' },
    ]);
    const plain = await cli(['validate', 'manifest.json', 'bad.json']);
    expect(plain.err).toContain('features.other: unknown-feature');
    expect(plain.err).not.toContain(secret);
    expect((await json('validate', 'manifest.json', 'missing.json')).code).toBe(1);
  });

  test('repeated keys, broken JSON and bytes that are not UTF-8 are refused without a quote', async () => {
    write('twice.json', JSON.stringify(config()).replace('{', `{"project":"${secret}",`));
    expect((await json('validate', 'manifest.json', 'twice.json')).value.issues).toEqual([
      { path: '', code: 'duplicate-key' },
    ]);
    write('broken.json', `{"a": ${secret}`);
    const broken = await cli(['validate', 'manifest.json', 'broken.json']);
    expect(broken.code).toBe(1);
    expect(broken.err).not.toContain(secret);
    // The replacement character would make this a valid project name.
    writeFileSync(
      path('bytes.json'),
      Buffer.from(JSON.stringify(config()).replace('shop', '\xff'), 'latin1'),
    );
    expect((await cli(['validate', 'manifest.json', 'bytes.json'])).code).toBe(1);
  });

  test('names in a document cannot control the terminal', async () => {
    write('evil.json', config({ '\u001b[2J': {} }));
    const { err } = await cli(['validate', 'manifest.json', 'evil.json']);
    expect(err).toContain('features.?[2J: unknown-feature');
    write('a.json', config());
    write('b.json', config({ 'x\n0 changed': {} }));
    const { out } = await cli(['diff', 'a.json', 'b.json']);
    expect(out).toBe('x?0 changed: added\n1 changed\n');
  });

  test('explain shows steps and the time used, never context values', async () => {
    write(
      'c.json',
      config({
        export: {
          ruleAssignments: [
            { id: 'pro', if: { attribute: 'plan', op: 'eq', value: 'pro' }, value: true },
          ],
        },
      }),
    );
    write('context.json', context);
    const args = ['explain', 'manifest.json', 'c.json', 'export', '--context', 'context.json'];
    const { value } = await json(...args, '--now', '7');
    expect(value).toMatchObject({ nowMs: 7, decision: { value: true, ruleId: 'pro' } });
    expect(JSON.stringify(value)).not.toContain(secret);
    const clock = await cli(args);
    expect(clock.out).toMatch(/Time: \d{13} \(system clock\)/);
    expect(clock.out).toContain('rule: match pro');
    write('context.json', { ...context, nowMs: 5 });
    expect((await cli(args)).out).toContain('Time: 5 (from the context)');
    expect((await json(...args, '--now', '7')).value.nowMs).toBe(7);

    const unknown = await json(...args.with(3, 'nothing'));
    expect(unknown.code).toBe(1);
    write('context.json', { ...context, environment: secret });
    const wrong = await cli(args);
    expect(wrong.code).toBe(1);
    expect(wrong.err).not.toContain(secret);
  });

  test('diff names changes and warns about moved people', async () => {
    const rollout = (percentageBps: number) => ({
      ruleAssignments: [
        { id: 'r', rollout: { key: 'k', identity: 'subjectId', percentageBps, value: true } },
      ],
    });
    write('a.json', config({ export: rollout(5_000) }));
    write('b.json', config({ export: rollout(1_000), home: { assign: 'modern' } }));
    const { value, code } = await json('diff', 'a.json', 'b.json');
    expect(code).toBe(0);
    expect(value.changes).toMatchObject([
      { feature: 'export', warnings: [{ ruleId: 'r', effect: 'shrinks' }] },
      { feature: 'home', after: { assign: 'modern' }, warnings: [] },
    ]);
    const { out } = await cli(['diff', 'a.json', 'b.json']);
    expect(out).toContain('export: changed (ruleAssignments)');
    expect(out).toContain('warning: rule r takes the value from some people');
    write('odd.json', config({ export: { ruleAssignments: 5 } }));
    expect((await json('diff', 'a.json', 'odd.json')).value.error).toContain('Run validate');
    write('list.json', []);
    expect((await json('diff', 'a.json', 'list.json')).code).toBe(1);
  });

  test('simulate reports the decisions that change', async () => {
    write('a.json', config());
    write(
      'b.json',
      config({
        home: { ruleAssignments: [{ id: 'later', window: { startMs: 10 }, value: 'modern' }] },
      }),
    );
    write('contexts.json', [context, { ...context, nowMs: 3 }]);
    const args = ['simulate', 'manifest.json', 'a.json', 'b.json', '--contexts', 'contexts.json'];
    const clock = await json(...args);
    expect(clock.value).toMatchObject({
      contexts: 2,
      nowMs: expect.any(Number),
      changes: [{ context: 0, feature: 'home', after: { value: 'modern' } }],
    });
    expect((await json(...args, '--now', '20')).value.changes).toHaveLength(2);
    expect((await cli(args)).out).toContain('context 0, home: "classic" (default) -> "modern"');
    // Without a context, or with one that cannot be evaluated, every change would look harmless.
    for (const list of [[], [{ subjectId: 'u' }], [null], ['text'], [context, null]]) {
      write('contexts.json', list);
      expect([list, (await cli(args)).code]).toEqual([list, 1]);
    }
  });

  test('simulate and explain treat tenants as having set nothing', async () => {
    const authority = { server: 'enforce', tenant: 'restrict' };
    write('manifest.json', {
      ...manifest,
      features: { export: { ...manifest.features.export, authority } },
    });
    write('a.json', config());
    write('b.json', config({ export: { enforce: true } }));
    const tenant = { ...context, tenantId: 't-1' };
    write('contexts.json', [tenant, context, tenant]);
    write('context.json', tenant);
    const { value } = await json(
      ...['simulate', 'manifest.json', 'a.json', 'b.json', '--contexts', 'contexts.json'],
    );
    expect(value.changes).toMatchObject(
      [0, 1, 2].map((context) => ({
        context,
        before: { reason: 'default' },
        after: { value: true },
      })),
    );
    const explained = await json(
      ...['explain', 'manifest.json', 'b.json', 'export', '--context', 'context.json'],
    );
    expect(explained.value.decision).toMatchObject({ value: true, reason: 'enforced' });
  });

  test('stale uses the given time and an optional configuration', async () => {
    write('c.json', config({ home: { assign: 'modern' } }));
    expect((await json('stale', 'manifest.json', '--now', '49')).value).toEqual({
      nowMs: 49,
      features: [],
    });
    expect((await json('stale', 'manifest.json', 'c.json', '--now', '50')).value.features).toEqual([
      { feature: 'export', owner: 'data', reasons: ['review-due'] },
      { feature: 'home', reasons: ['same-for-everyone'] },
    ]);
    expect((await cli(['stale', 'manifest.json'])).out).toMatch(/^Time: \d{13} \(system clock\)/);
  });

  test('generate prints the same canonical text for a module and for its own output', async () => {
    const module = `export const definitions = ${JSON.stringify(manifest)}`;
    write('named.mjs', `${module};`);
    write('typed.ts', `${module} as const;`);
    write('default.mjs', `export default ${JSON.stringify(manifest)};`);
    const { out, code } = await cli(['generate', 'manifest.json']);
    expect(code).toBe(0);
    expect(out).toStartWith('{"attributes":{"plan":"string"},"features":{"export":{"default"');
    write('again.json', out);
    for (const file of ['named.mjs', 'typed.ts', 'default.mjs', 'again.json'])
      expect(await cli(['generate', file])).toEqual({ out, err: '', code: 0 });
    // Not a copy of the manifest above: this is what a real module looks like.
    const engine = import.meta.resolve('@joinbud/gate');
    write(
      'real.mjs',
      `import { defineFeatures } from ${JSON.stringify(engine)};
      // A module of an application may keep the process alive.
      setInterval(() => {}, 1000);
      export const definitions = defineFeatures(${JSON.stringify(manifest.features)}, ${JSON.stringify({ id: manifest.id, attributes: manifest.attributes })});`,
    );
    expect(await cli(['generate', 'real.mjs'])).toEqual({ out, err: '', code: 0 });
    write('empty.mjs', 'export const other = 1;');
    write('throws.mjs', 'throw new Error("no");');
    expect((await cli(['generate', 'empty.mjs'])).code).toBe(1);
    expect((await cli(['generate', 'throws.mjs'])).code).toBe(1);
  });

  test('doctor checks the directory and leaves nothing behind', async () => {
    expect((await json('doctor')).value).toMatchObject({ publishing: true, typescript: true });
    expect(readdirSync(directory)).toEqual(['manifest.json']);
    chmodSync(directory, 0o555);
    const { code } = await cli(['doctor']);
    chmodSync(directory, 0o755);
    expect(code).toBe(1);
  });
});

describe('publishing', () => {
  test('numbers revisions itself and keeps every one of them', async () => {
    const before = Date.now();
    write('draft.json', config({ export: { assign: true } }, { revision: 77, rollbackOf: 3 }));
    expect(await publish('draft.json', 0)).toEqual({
      code: 0,
      silent: true,
      value: { revision: 1 },
    });
    chmodSync(path('live.json'), 0o600);
    write('draft.json', config());
    expect((await publish('draft.json', 1)).value).toEqual({ revision: 2 });
    expect(statSync(path('live.json')).mode & 0o777).toBe(0o600);
    // The history has the same contents, so it must not be open to more people.
    expect(statSync(path('live.json.history/2.json')).mode & 0o777).toBe(0o600);
    expect(read('live.json')).toMatchObject({ revision: 2, features: {} });
    expect(read('live.json').issuedAtMs).toBeGreaterThanOrEqual(before);
    expect(read('live.json.history/2.json')).toEqual(read('live.json'));
    const first = read('live.json.history/1.json');
    expect(first).toMatchObject({ revision: 1, features: { export: { assign: true } } });
    expect(first).not.toHaveProperty('rollbackOf');
    expect(readdirSync(directory).sort()).toEqual([
      'draft.json',
      'live.json',
      'live.json.history',
      'manifest.json',
    ]);
  });

  test('a refusal changes nothing', async () => {
    write('live.json', config({}, { revision: 4 }));
    chmodSync(path('live.json'), 0o600);
    const text = readFileSync(path('live.json'), 'utf8');
    write('good.json', config());
    write('bad.json', config({ export: { assign: 'yes' } }));
    write('staging.json', config({}, { environment: 'staging' }));
    write('twice.json', '{"a":1,"a":2}');
    const refused = [
      await publish('good.json', 3),
      await publish('good.json', 0),
      await publish('bad.json', 4),
      await publish('staging.json', 4),
      await publish('twice.json', 4),
      await rollback(3, 4),
    ];
    expect(refused.map(({ code }) => code)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(refused[0].value.error).toBe('live.json is at revision 4, not 3');
    expect(readFileSync(path('live.json'), 'utf8')).toBe(text);
    expect(existsSync(path('live.json.history'))).toBe(false);
    expect(existsSync(path('live.json.lock'))).toBe(false);
    // A file that was written by hand enters the history when it is replaced.
    expect((await publish('good.json', 4)).value).toEqual({ revision: 5 });
    expect(readdirSync(path('live.json.history')).sort()).toEqual(['4.json', '5.json']);
    for (const name of ['4.json', '5.json'])
      expect(statSync(path(`live.json.history/${name}`)).mode & 0o777).toBe(0o600);
  });

  test('contents reach the disk before a file is replaced', async () => {
    write(
      'order.mjs',
      `import fs from 'node:fs';
      const { fsyncSync, renameSync } = fs;
      let synced = false;
      fs.fsyncSync = (handle) => { fsyncSync(handle); synced = true; };
      fs.renameSync = (from, to) => {
        if (!synced) throw new Error('not synced');
        synced = false;
        renameSync(from, to);
      };`,
    );
    write('draft.json', config());
    const args = ['publish', 'manifest.json', 'draft.json', '--to', 'live.json', '--expect', '0'];
    expect(await cli(args, path('order.mjs'))).toMatchObject({ code: 0, err: '' });
  });

  test('one of ten publishers at once wins', async () => {
    write('live.json', config());
    const drafts = Array.from({ length: 10 }, (_, i) => `draft-${i}.json`);
    drafts.forEach((name, i) => {
      write(name, config({ home: { window: { startMs: i } } }));
    });
    const results = await Promise.all(drafts.map((name) => publish(name, 1)));
    const winners = results.flatMap(({ code }, i) => (code === 0 ? [i] : []));
    expect(winners).toHaveLength(1);
    expect(read('live.json')).toMatchObject({
      revision: 2,
      features: { home: { window: { startMs: winners[0] } } },
    });
    expect(read('live.json.history/2.json')).toEqual(read('live.json'));
  });

  test('a lock stops publication and the error says how to remove it', async () => {
    write('live.json', config());
    write('live.json.lock', '1');
    write('draft.json', config());
    const { code, value } = await publish('draft.json', 1);
    expect(code).toBe(1);
    expect(value.error).toContain('delete live.json.lock');
    expect(read('live.json').revision).toBe(1);
    expect(existsSync(path('live.json.lock'))).toBe(true);
  });

  test('a symbolic link stays one and shares the lock of its target', async () => {
    write('real.json', config());
    symlinkSync('real.json', path('live.json'));
    write('draft.json', config());
    expect((await publish('draft.json', 1)).code).toBe(0);
    expect(read('real.json').revision).toBe(2);
    write('real.json.lock', '1');
    expect((await publish('draft.json', 2)).code).toBe(1);
  });

  test('a file that was edited or replaced by an older one is refused', async () => {
    write('draft.json', config());
    await publish('draft.json', 0);
    await publish('draft.json', 1);
    const live = read('live.json');
    write('live.json', { ...live, features: { export: { assign: true } } });
    expect((await publish('draft.json', 2)).value.error).toContain('was edited');
    write('live.json', read('live.json.history/1.json'));
    expect((await publish('draft.json', 1)).value.error).toContain('revision 2 was published');
    rmSync(path('live.json'));
    expect((await publish('draft.json', 0)).code).toBe(1);
    // The remedy in the message works.
    write('live.json', read('live.json.history/2.json'));
    expect((await publish('draft.json', 2)).code).toBe(0);
  });

  test('a draft drops a kill switch only by name', async () => {
    const later = Date.now() + 3_600_000;
    write(
      'live.json',
      config({
        export: { killSwitch: true },
        home: { killSwitch: true, killSwitchUntilMs: later },
      }),
    );
    write('none.json', config({ home: { killSwitch: true, killSwitchUntilMs: later - 1 } }));
    write('kept.json', config({ export: { killSwitch: true }, home: { killSwitch: true } }));
    const silent = await publish('none.json', 1);
    expect(silent.code).toBe(1);
    expect(silent.value.error).toContain('in effect: export, home.');
    const lift = '--lift-kill-switch';
    expect((await publish('none.json', 1, lift, 'export')).value.error).toContain('effect: home.');
    expect((await publish('kept.json', 1, lift, 'export')).code).toBe(1);
    expect((await publish('kept.json', 1)).code).toBe(0);
    expect((await publish('none.json', 2, lift, 'export', lift, 'home')).code).toBe(0);
    // One that has lapsed is not in effect.
    write('live.json', config({ export: { killSwitch: true, killSwitchUntilMs: 5 } }));
    rmSync(path('live.json.history'), { recursive: true });
    write('empty.json', config());
    expect((await publish('empty.json', 1)).code).toBe(0);
  });
});

describe('rollback', () => {
  test('restores content as a new revision and keeps the kill switches of now', async () => {
    const until = Date.now() + 3_600_000;
    write(
      'one.json',
      config({ export: { assign: true, killSwitch: true } }, { expiresAtMs: until }),
    );
    write('two.json', config({ home: { killSwitch: true, killSwitchUntilMs: until } }));
    await publish('one.json', 0);
    expect((await publish('two.json', 1, '--lift-kill-switch', 'export')).code).toBe(0);
    expect(await rollback(1, 2)).toEqual({
      code: 0,
      silent: true,
      value: { revision: 3, rollbackOf: 1 },
    });
    const live = read('live.json');
    expect(live).toMatchObject({ revision: 3, rollbackOf: 1 });
    expect(live.features).toEqual({
      export: { assign: true },
      home: { killSwitch: true, killSwitchUntilMs: until },
    });
    // The expiry of an old revision has often passed.
    expect(live).not.toHaveProperty('expiresAtMs');
    expect(read('live.json.history/3.json')).toEqual(live);
    expect((await rollback(1, 2)).code).toBe(1);
  });

  test('restores the segments of that time, and compares them without naming members', async () => {
    const segments = { beta: { identity: 'subjectId', members: ['u1', 'u2'] } };
    write('one.json', config({}, { schemaVersion: 2, segments }));
    write('two.json', config());
    await publish('one.json', 0);
    await publish('two.json', 1);
    expect(read('live.json')).not.toHaveProperty('segments');
    expect((await rollback(1, 2)).code).toBe(0);
    expect(read('live.json')).toMatchObject({ schemaVersion: 2, segments });
    const { value } = await json('diff', 'two.json', 'one.json');
    expect(value).toEqual({
      changes: [],
      segments: [{ segment: 'beta', after: { identity: 'subjectId', size: 2 }, added: 2 }],
    });
    expect((await rollback(2, 3)).code).toBe(0);
    expect(read('live.json')).toMatchObject({ schemaVersion: 1 });
    expect(read('live.json')).not.toHaveProperty('segments');
  });

  test('other files in the history do not count as revisions', async () => {
    write('one.json', config());
    expect((await publish('one.json', 0)).code).toBe(0);
    write('live.json.history/2024-backup.json', {});
    write('live.json.history/7 copy.json', {});
    expect((await publish('one.json', 1)).code).toBe(0);
    // Left behind by a publication that was interrupted.
    write('live.json.history/3.json.tmp', '');
    expect((await publish('one.json', 2)).code).toBe(1);
  });

  test('refuses to drop a kill switch of a feature that is no longer defined', async () => {
    write('one.json', config());
    write('two.json', config({ export: { killSwitch: true } }));
    await publish('one.json', 0);
    await publish('two.json', 1);
    const { export: _, ...features } = manifest.features;
    write('manifest.json', { ...manifest, features });
    const { code, value } = await rollback(1, 2);
    expect(code).toBe(1);
    expect(value.error).toContain('does not define: export.');
    expect(read('live.json').revision).toBe(2);
    // The remedy in the message works.
    expect((await publish('one.json', 2, '--lift-kill-switch', 'export')).code).toBe(0);
    expect((await rollback(1, 3)).code).toBe(0);
  });

  test('a revision that would already be expired is refused', async () => {
    write('draft.json', config({}, { expiresAtMs: 9_000 }));
    expect((await publish('draft.json', 0)).code).toBe(1);
    expect(existsSync(path('live.json'))).toBe(false);
    write('live.json', config({}, { revision: 2, expiresAtMs: 9_000 }));
    mkdirSync(path('live.json.history'));
    write('live.json.history/1.json', config());
    expect((await rollback(1, 2)).value.error).toContain('already be expired');
    expect(read('live.json').revision).toBe(2);
  });

  test('refuses content that no longer fits the definitions', async () => {
    write('one.json', config({ export: { assign: true } }));
    write('two.json', config());
    await publish('one.json', 0);
    await publish('two.json', 1);
    const { export: _, ...features } = manifest.features;
    write('manifest.json', { ...manifest, features });
    const { code, value } = await rollback(1, 2);
    expect(code).toBe(1);
    expect(value.issues).toEqual([{ path: 'features.export', code: 'unknown-feature' }]);
    expect(read('live.json').revision).toBe(2);
  });
});

// Kills the process before the nth call that changes files, and halfway through a write.
const crash = `
import fs from 'node:fs';
let left = Number(process.env.CRASH_AT);
for (const name of ['openSync', 'writeFileSync', 'fsyncSync', 'fchmodSync', 'closeSync', 'renameSync', 'mkdirSync', 'rmSync']) {
  const real = fs[name];
  fs[name] = (...args) => {
    if (left-- === 0) {
      if (name === 'writeFileSync') real(args[0], args[1].slice(0, args[1].length / 2), args[2]);
      process.kill(process.pid, 'SIGKILL');
    }
    return real(...args);
  };
}
`;

describe('a process that dies', () => {
  for (const [name, args] of [
    ['publishing', ['publish', 'manifest.json', 'draft.json', '--to', 'live.json']],
    ['rolling back', ['rollback', 'manifest.json', 'live.json', '--to-revision', '1']],
  ] as const)
    test(`while ${name} leaves a complete file, and the next attempt works`, async () => {
      write('crash.mjs', crash);
      write('draft.json', config({ export: { assign: true } }));
      const old = config({}, { revision: 2 });
      const results = new Set<number>();
      let point = 0;
      for (; ; point++) {
        for (const file of ['live.json', 'live.json.history', 'live.json.lock', 'live.json.tmp'])
          rmSync(path(file), { recursive: true, force: true });
        mkdirSync(path('live.json.history'));
        write('live.json.history/1.json', config());
        write('live.json', old);
        const command = (revision: number) => [...args, '--expect', `${revision}`];
        const { code } = await cli(command(2), path('crash.mjs'), { CRASH_AT: `${point}` });
        const { revision } = read('live.json');
        if (code === 0) break;
        results.add(revision);
        if (revision === 2) expect(read('live.json')).toEqual(old);
        else expect(revision).toBe(3);
        rmSync(path('live.json.lock'), { force: true });
        const retry = await cli(command(revision));
        expect([point, retry.code, retry.err]).toEqual([point, 0, '']);
        expect(read('live.json').revision).toBe(revision + 1);
        for (let n = 1; n <= revision + 1; n++)
          expect(read(`live.json.history/${n}.json`).revision).toBe(n);
      }
      // Both outcomes were seen, so the crashes happened before and after the publication.
      expect([...results].sort()).toEqual([2, 3]);
      expect(point).toBeGreaterThan(12);
    }, 60_000);
});
