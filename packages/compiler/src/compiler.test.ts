import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CompilerHost, type CompilerOptions, createCompilerHost } from '@joinbud/compiler';

const hosts: CompilerHost[] = [];
const fixtures: string[] = [];
const executable = fileURLToPath(
  new URL('../../../target/debug/joinbud-compiler', import.meta.url),
);

function owner(options?: CompilerOptions) {
  const host = createCompilerHost(options);
  hosts.push(host);
  return {
    host,
    input: {
      sourceId: 'app.ts',
      sourceRevision: 1,
      buildGeneration: host.beginBuild(),
      environment: 'client' as const,
      source: 'α\r\nhello',
    },
  };
}

// A contributor fixture injects one process fault at the same boundary as the real executable.
function faultyBinary(program: (directory: string) => string) {
  const directory = mkdtempSync(join(tmpdir(), 'joinbud-protocol-'));
  fixtures.push(directory);
  const binary = join(directory, 'faulty-compiler');
  writeFileSync(binary, `#!/bin/sh\n${program(directory)}`, { mode: 0o700 });
  return binary;
}

afterEach(() => {
  for (const host of hosts.splice(0)) host.close();
  for (const path of fixtures.splice(0)) rmSync(path, { recursive: true, force: true });
});

test('one native session serves interleaved modules and runtime targets', async () => {
  const { host, input } = owner();
  const results = await Promise.all([
    host.analyze({ ...input, sourceRevision: 8 }),
    host.analyze({ ...input, sourceId: 'b.ts', source: '' }),
    host.analyze({ ...input, environment: 'ssr', source: 'x\n' }),
  ]);
  expect(results.map((result) => [result.utf8Bytes, result.lines])).toEqual([
    [9, 2],
    [0, 0],
    [2, 1],
  ]);
  expect(new Set(results.map((result) => result.sessionId)).size).toBe(1);
});

test('rapid edits and superseded builds discard their obsolete results', async () => {
  const { host, input } = owner();
  const older = host.analyze(input);
  const latest = { ...input, sourceRevision: 2, source: 'new' };
  const edited = host.analyze(latest);
  await expect(older).rejects.toThrow('Obsolete compiler response');
  expect((await edited).utf8Bytes).toBe(3);
  await expect(host.analyze(input)).rejects.toThrow('Obsolete or conflicting');
  await expect(host.analyze({ ...latest, source: 'changed' })).rejects.toThrow('conflicting');
  const oldBuild = host.analyze(latest);
  const buildGeneration = host.beginBuild();
  await expect(oldBuild).rejects.toThrow('Obsolete compiler response');
  await expect(host.analyze(input)).rejects.toThrow('Obsolete build generation');
  expect((await host.analyze({ ...input, buildGeneration })).lines).toBe(2);
});

test('bounded concurrency, frame size and disposal are observable', async () => {
  const { host, input } = owner({ maxPending: 1 });
  const first = host.analyze(input);
  await expect(host.analyze(input)).rejects.toThrow('concurrency limit');
  await first;
  await expect(
    host.analyze({ ...input, sourceRevision: 2, source: 'α'.repeat(530_000) }),
  ).rejects.toThrow('frame limit');
  const inFlight = host.analyze({ ...input, sourceRevision: 3 });
  host.close();
  await expect(inFlight).rejects.toThrow('closed');
  await expect(host.analyze(input)).rejects.toThrow('closed');
  expect(() => host.beginBuild()).toThrow('closed');
});

test('wire-size rejections preserve the current snapshot and permit a corrected next revision', async () => {
  const { host, input } = owner();
  const first = host.analyze(input);
  for (const source of ['x'.repeat(1_048_576), 'α'.repeat(530_000), '\0'.repeat(176_000)]) {
    await expect(host.analyze({ ...input, sourceRevision: 2, source })).rejects.toThrow(
      'frame limit',
    );
  }
  await expect(host.analyze({ ...input, sourceRevision: 2, source: '\ud800' })).rejects.toThrow(
    'valid Unicode',
  );
  const before = await first;
  expect(before.lines).toBe(2);
  const corrected = await host.analyze({ ...input, sourceRevision: 2, source: '🍎\n' });
  expect(corrected.utf8Bytes).toBe(5);
  expect(corrected.sessionId).toBe(before.sessionId);
});

test('a crashed process rejects pending jobs and the next call starts a native session', async () => {
  let pidFile = '';
  const binary = faultyBinary((directory) => {
    pidFile = join(directory, 'compiler.pid');
    return `echo $$ > "${pidFile}"\nexec "${executable}" "$@"\n`;
  });
  const { host, input } = owner({ binary });
  const before = await host.analyze(input);
  process.kill(Number(readFileSync(pidFile, 'utf8')), 'SIGKILL');
  await expect(host.analyze(input)).rejects.toThrow();
  const after = await host.analyze(input);
  expect(after.sessionId).not.toBe(before.sessionId);
  expect(after.utf8Bytes).toBe(9);
});

test('a stalled handshake times out, and invalid native frames fail promptly', async () => {
  const { host, input } = owner({ binary: faultyBinary(() => 'exec sleep 10\n'), timeoutMs: 100 });
  await expect(host.analyze(input)).rejects.toThrow('timed out');
  const broken = owner({
    binary: faultyBinary(() => "printf '\\000\\000\\000\\000'\nexec sleep 10\n"),
  });
  await expect(broken.host.analyze(broken.input)).rejects.toThrow('Invalid compiler frame length');
});
