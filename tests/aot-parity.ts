/**
 * The ADR-23 parity rule as a test helper: run the same fixtures through a JIT path and an AOT
 * path and report every fixture where they differ. A thrown error counts as an outcome, compared
 * by its name and message, so an AOT path must also fail where the JIT path fails.
 */
import { deepEquals } from 'bun';

/** What one path did with one fixture. */
export type Outcome = { value: unknown } | { error: { name: string; message: string } };

/** A fixture whose two outcomes differ. */
export interface Mismatch<F> {
  fixture: F;
  jit: Outcome;
  aot: Outcome;
}

function run<F>(path: (fixture: F) => unknown, fixture: F): Outcome {
  try {
    return { value: path(fixture) };
  } catch (error) {
    const { name, message } = error instanceof Error ? error : new Error(String(error));
    return { error: { name, message } };
  }
}

/**
 * Compare a JIT and an AOT path over fixtures.
 *
 * @param fixtures - Inputs both paths receive.
 * @param jit - The run-time path, the reference.
 * @param aot - The path that uses precompiled definitions.
 * @returns The fixtures whose outcomes differ; empty when the paths agree.
 */
export function parity<F>(
  fixtures: readonly F[],
  jit: (fixture: F) => unknown,
  aot: (fixture: F) => unknown,
): Mismatch<F>[] {
  return fixtures.flatMap((fixture) => {
    const a = run(jit, fixture);
    const b = run(aot, fixture);
    return deepEquals(a, b, true) ? [] : [{ fixture, jit: a, aot: b }];
  });
}

async function settle(path: () => unknown): Promise<Outcome> {
  try {
    return { value: await path() };
  } catch (error) {
    const { name, message } = error instanceof Error ? error : new Error(String(error));
    return { error: { name, message } };
  }
}

/**
 * {@link parity} for paths that return promises, such as router recognition.
 *
 * @param fixtures - Inputs both paths receive.
 * @param jit - The run-time path, the reference.
 * @param aot - The path that uses precompiled definitions.
 * @returns The fixtures whose outcomes differ; empty when the paths agree.
 */
export async function parityAsync<F>(
  fixtures: readonly F[],
  jit: (fixture: F) => unknown,
  aot: (fixture: F) => unknown,
): Promise<Mismatch<F>[]> {
  const out: Mismatch<F>[] = [];
  for (const fixture of fixtures) {
    const a = await settle(() => jit(fixture));
    const b = await settle(() => aot(fixture));
    if (!deepEquals(a, b, true)) out.push({ fixture, jit: a, aot: b });
  }
  return out;
}
