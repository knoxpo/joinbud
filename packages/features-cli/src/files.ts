// The default import, not named ones, so that the tests can stop the process before any call.
import fs from 'node:fs';
import type { FeatureConfig, Issue } from '@joinbud/features';
import { canonicalJson, parseJson } from '@joinbud/features/schema';

/** A failure to report to the user, with the exit code it leads to. */
export class Refusal extends Error {
  /** Problems found in a document. */
  readonly issues: readonly Issue[];
  /** 1 when a check failed or an operation was refused, 2 for wrong usage. */
  readonly exitCode: 1 | 2;
  /**
   * Create a refusal.
   * @param message - Explanation without document contents.
   * @param issues - Problems found in a document.
   * @param exitCode - Exit code of the command.
   */
  constructor(message: string, issues: readonly Issue[] = [], exitCode: 1 | 2 = 1) {
    super(message);
    this.issues = issues;
    this.exitCode = exitCode;
  }
}

/**
 * Read a text file.
 * @param file - Path to read.
 * @returns Its text, or undefined when it does not exist.
 * @throws {@link Refusal} when it cannot be read or is not UTF-8.
 */
export function readText(file: string): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(file));
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'ENOENT') return undefined;
    throw new Refusal(`Cannot read ${file} (${code})`);
  }
}

/**
 * Read strict JSON.
 * @param file - Path to read.
 * @returns The value, or undefined when the file does not exist.
 * @throws {@link Refusal} when the file is not strict JSON.
 */
export function readJson(file: string): unknown {
  const text = readText(file);
  if (text === undefined) return undefined;
  const parsed = parseJson(text);
  if (!parsed.ok) throw new Refusal(`${file} is not acceptable JSON`, parsed.issues);
  return parsed.value;
}

/**
 * Read a configuration without a manifest. Only its revision and the presence of policies are
 * checked, so treat everything below `features` as unknown.
 * @param file - Path to read.
 * @returns The configuration, or undefined when the file does not exist.
 * @throws {@link Refusal} when the file is something else.
 */
export function readConfig(file: string): FeatureConfig | undefined {
  const value = readJson(file);
  if (value === undefined) return undefined;
  const { revision, features } = Object(value) as FeatureConfig;
  if (
    !Number.isSafeInteger(revision) ||
    revision < 1 ||
    typeof features !== 'object' ||
    features === null ||
    Array.isArray(features)
  )
    throw new Refusal(`${file} is not a configuration`);
  return value as FeatureConfig;
}

/** Readers see the whole old file or the whole new one, even if the process dies. */
function replace(file: string, text: string, mode: number | undefined): void {
  const temporary = `${file}.tmp`;
  const handle = fs.openSync(temporary, 'w');
  try {
    if (mode !== undefined) fs.fchmodSync(handle, mode & 0o777);
    fs.writeFileSync(handle, text);
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(temporary, file);
}

/**
 * Replace a published configuration with its next revision, unless someone else did.
 * @param file - Published configuration.
 * @param expected - Revision that must be in effect; 0 when nothing is published.
 * @param next - Makes the text of the new revision from the one in effect. It also receives a
 * reader of earlier revisions. Nothing is written when it throws.
 * @returns Whether the new revision is in the history too. If not, the next change adds it.
 * @throws {@link Refusal} when the file is locked, or not in the expected state.
 */
export function change(
  file: string,
  expected: number,
  next: (
    current: FeatureConfig | undefined,
    earlier: (revision: number) => FeatureConfig | undefined,
  ) => string,
): boolean {
  // Renaming over a symbolic link would replace the link, and two links would have two locks.
  const target = fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()
    ? fs.realpathSync(file)
    : file;
  const lock = `${target}.lock`;
  const history = `${target}.history`;
  const at = (revision: number) => `${history}/${revision}.json`;
  try {
    fs.writeFileSync(lock, `${process.pid}\n`, { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    throw new Refusal(
      `${file} is being changed by another process. If that process crashed, delete ${lock} and try again. The file contains its process id.`,
    );
  }
  try {
    const current = readConfig(target);
    const revision = current?.revision ?? 0;
    if (revision !== expected)
      throw new Refusal(`${file} is at revision ${revision}, not ${expected}`);
    // Publishing a number twice would leave clients on the first content.
    const newest = Math.max(
      0,
      ...(fs.existsSync(history) ? fs.readdirSync(history) : []).map((name) =>
        Number(/^(\d+)\.json(\.tmp)?$/.exec(name)?.[1] ?? 0),
      ),
    );
    if (newest > revision)
      throw new Refusal(
        `${file} is at revision ${revision}, but revision ${newest} was published. Copy ${at(newest)} over it first.`,
      );
    const recorded = current && readConfig(at(revision));
    if (recorded && canonicalJson(recorded) !== canonicalJson(current))
      throw new Refusal(
        `${file} was edited after it was published. Keep the edit as a draft, copy ${at(revision)} over the file, and publish the draft.`,
      );
    // The history must not be readable by more people than the file.
    const mode = fs.statSync(target, { throwIfNoEntry: false })?.mode;
    const text = next(current, (wanted) => readConfig(at(wanted)));
    fs.mkdirSync(history, { recursive: true });
    // The first file, or one whose publisher died, is not in the history yet.
    if (current && !recorded) replace(at(revision), `${canonicalJson(current)}\n`, mode);
    replace(target, text, mode);
    // Only after publication, so that the history never lists a revision nobody could see.
    try {
      replace(at(revision + 1), text, mode);
      return true;
    } catch {
      return false;
    }
  } finally {
    fs.rmSync(lock, { force: true });
  }
}
