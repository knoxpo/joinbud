import { spawnSync } from 'node:child_process';

export function invoke(args: unknown[], arity: number, maxInput: number): number {
  if (
    args.length !== arity ||
    args.some(
      (value) =>
        typeof value !== 'number' ||
        !Number.isInteger(value) ||
        value < 0 ||
        value > maxInput ||
        Object.is(value, -0),
    )
  ) {
    throw new RangeError(`Native function expects ${arity} integers between 0 and ${maxInput}`);
  }
  const result = spawnSync(process.argv[2], args.map(String), {
    encoding: 'utf8',
    maxBuffer: 4_096,
    timeout: 5_000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || 'Native calculation exited before returning a value');
  }
  const value: unknown = JSON.parse(result.stdout);
  if (typeof value !== 'number' || !Number.isSafeInteger(value)) {
    throw new Error('Native calculation returned an invalid integer');
  }
  if (process.env.JOINBUD_NATIVE_TRACE === '1') {
    console.error(`rust calculation: ${JSON.stringify(args)} => ${value}`);
  }
  return value;
}
