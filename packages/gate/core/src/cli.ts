// The commands of `joinbud gate`. The `joinbud` executable finds this file in the project's own
// `@joinbud/gate`, so the rules are always those the application runs.
import { mkdtempSync, rmSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { diffPolicies, diffSegments, simulate, staleFeatures } from './analysis.js';
import { change, Refusal, readConfig, readJson, readText } from './cli-files.js';
import {
  configured,
  createFeatures,
  type EvaluationContext,
  type FeatureConfig,
  type FeatureManifest,
  type FeaturePolicy,
  FeaturesError,
  type TenantConfig,
  type Validation,
} from './index.js';
import { canonicalJson, parseConfig, parseManifest, validateManifest } from './schema.js';

const options = {
  json: { type: 'boolean' },
  now: { type: 'string' },
  context: { type: 'string' },
  contexts: { type: 'string' },
  to: { type: 'string' },
  expect: { type: 'string' },
  'to-revision': { type: 'string' },
  'lift-kill-switch': { type: 'string', multiple: true },
} as const;

type Values = ReturnType<typeof parseArgs<{ options: typeof options }>>['values'];
type Option = keyof typeof options;

interface Output {
  /** Printed with `--json`. */
  readonly json: unknown;
  /** Printed without it. */
  readonly text: string;
}

interface Command {
  readonly usage: string;
  /** Fewest and most file or feature arguments. */
  readonly count: readonly [number, number];
  readonly needs?: readonly Option[];
  readonly may?: readonly Option[];
  run(args: readonly string[], values: Values): Output | Promise<Output>;
}

function present<T>(value: T | undefined, file: string): T {
  if (value === undefined) throw new Refusal(`${file} does not exist`);
  return value;
}

function valid<T>(result: Validation<T>, what: string): T {
  if (!result.ok) throw new Refusal(`${what} is not valid`, result.issues);
  return result.value;
}

async function manifestFrom(file: string): Promise<FeatureManifest> {
  const type = extname(file);
  if (type === '.json') return valid(parseManifest(present(readText(file), file)), file);
  if (!['.ts', '.mts', '.js', '.mjs'].includes(type))
    throw new Refusal(`${file} must end in .json, .ts, .mts, .js or .mjs`, [], 2);
  let module: { definitions?: unknown; default?: unknown };
  try {
    module = await import(pathToFileURL(resolve(file)).href);
  } catch (error) {
    throw new Refusal(`Cannot load ${file}: ${error instanceof Error ? error.message : 'unknown'}`);
  }
  return valid(validateManifest(module.definitions ?? module.default), file);
}

const configFrom = (manifest: FeatureManifest, file: string) =>
  valid(parseConfig(manifest, present(readText(file), file)), file);

function whole(name: Option, text: string | undefined): number {
  const value = Number(text);
  if (!/^\d+$/.test(text ?? '') || !Number.isSafeInteger(value))
    throw new Refusal(`--${name} must be a whole number`, [], 2);
  return value;
}

const given = (now: string | undefined) => (now === undefined ? undefined : whole('now', now));

const timeLine = (nowMs: number, now: string | undefined) =>
  `Time: ${nowMs}${now === undefined ? ' (system clock)' : ''}`;

/** `--now` precedes the time in a context, and the clock serves contexts that have none. */
function timed(contexts: readonly unknown[], now: string | undefined) {
  const nowMs = given(now) ?? Date.now();
  const keeps = (context: unknown) =>
    now === undefined && Object(context as EvaluationContext).nowMs !== undefined;
  return {
    contexts: contexts.map((context) =>
      keeps(context) ? context : { ...(context as object), nowMs },
    ) as EvaluationContext[],
    /** Absent when no context needed it. */
    nowMs: contexts.every(keeps) ? undefined : nowMs,
  };
}

/**
 * Empty configurations of the tenants in the contexts. Without them, features with tenant authority
 * would wait for one, and a change to them would not show.
 */
function tenantsOf(
  contexts: readonly EvaluationContext[],
  { project, environment, manifestId }: FeatureConfig,
): TenantConfig[] {
  return [...new Set(contexts.map(({ tenantId }) => tenantId))].flatMap((tenantId) =>
    tenantId
      ? [
          {
            schemaVersion: 1,
            revision: 1,
            project,
            environment,
            manifestId,
            tenantId,
            features: {},
          },
        ]
      : [],
  );
}

/** A line break in a name must not look like another line of output. */
const lines = (...text: (string | undefined)[]) =>
  text
    .filter((line) => line !== undefined)
    .map((line) => line.replaceAll('\n', '?'))
    .join('\n');

/** Kill switches in effect. Reads carefully, since the definitions may have changed since. */
function kills(config: FeatureConfig | undefined): Map<string, number> {
  const now = Date.now();
  return new Map(
    Object.entries(config?.features ?? {}).flatMap(([feature, policy]) => {
      const { killSwitch, killSwitchUntilMs: until } = Object(policy) as FeaturePolicy;
      const end = typeof until === 'number' ? until : Number.POSITIVE_INFINITY;
      return killSwitch === true && end > now ? [[feature, end] as const] : [];
    }),
  );
}

/** Text of a new revision. Parsing it again proves that readers will accept it. */
function document(manifest: FeatureManifest, config: object, revision: number, what: string) {
  const text = `${canonicalJson({ ...config, revision, issuedAtMs: Date.now() })}\n`;
  const { expiresAtMs = Number.POSITIVE_INFINITY } = valid(parseConfig(manifest, text), what);
  // It would turn features off for everyone, and the command would report success.
  if (expiresAtMs <= Date.now())
    throw new Refusal(
      `${what} would already be expired. Publish a draft with a later expiresAtMs.`,
    );
  return text;
}

function changed(
  json: { revision: number; rollbackOf?: number },
  file: string,
  archived: boolean,
): Output {
  if (!archived)
    console.error(`Revision ${json.revision} is published but not yet in the history of ${file}`);
  return { json, text: `Published revision ${json.revision} to ${file}` };
}

const commands: { readonly [name: string]: Command } = {
  validate: {
    usage: 'validate <manifest> <config>',
    count: [2, 2],
    async run([manifest, file]) {
      const { project, environment, revision } = configFrom(await manifestFrom(manifest), file);
      return {
        json: { ok: true, project, environment, revision },
        text: `${file} is valid: ${project}, ${environment}, revision ${revision}`,
      };
    },
  },
  explain: {
    usage: 'explain <manifest> <config> <feature> --context <file> [--now <ms>]',
    count: [3, 3],
    needs: ['context'],
    may: ['now'],
    async run([manifest, file, feature], { context = '', now }) {
      const definitions = await manifestFrom(manifest);
      const config = configFrom(definitions, file);
      const { contexts, nowMs } = timed([present(readJson(context), context)], now);
      const features = createFeatures({
        definitions,
        project: configured(config.project),
        environment: config.environment,
        config,
      });
      const scope = features.scope(contexts[0]);
      for (const tenant of tenantsOf(contexts, config)) features.apply(tenant, tenant.tenantId);
      const explanation = scope.explain(feature);
      const { value, status, reason, source, ruleId, revision } = explanation.decision;
      return {
        json: explanation,
        text: lines(
          `${feature}: ${JSON.stringify(value)}`,
          `Status: ${status}, reason: ${reason}, source: ${source}, revision: ${revision}${ruleId === undefined ? '' : `, rule: ${ruleId}`}`,
          nowMs === undefined
            ? `Time: ${explanation.nowMs} (from the context)`
            : timeLine(nowMs, now),
          ...explanation.steps.map(
            ({ stage, outcome, id, bucket }) =>
              `  ${stage}: ${outcome}${id === undefined ? '' : ` ${id}`}${bucket === undefined ? '' : ` (bucket ${bucket})`}`,
          ),
        ),
      };
    },
  },
  diff: {
    usage: 'diff <old> <new>',
    count: [2, 2],
    run([old, now]) {
      const [a, b] = [old, now].map((file) => present(readConfig(file), file));
      let changes: ReturnType<typeof diffPolicies>;
      let segments: ReturnType<typeof diffSegments>;
      try {
        changes = diffPolicies(a.features, b.features);
        segments = diffSegments(a.segments ?? {}, b.segments ?? {});
      } catch {
        throw new Refusal('The policies cannot be compared. Run validate on both files.');
      }
      return {
        json: { changes, ...(segments.length ? { segments } : {}) },
        text: lines(
          ...segments.map(
            ({ segment, before, after }) =>
              `segment ${segment}: ${!before ? 'added' : !after ? 'removed' : 'changed'}`,
          ),
          ...changes.flatMap(({ feature, before, after, warnings }) => {
            const fields = Object.keys({ ...before, ...after }).filter(
              (field) =>
                canonicalJson(Object(before)[field]) !== canonicalJson(Object(after)[field]),
            );
            const kind = !before ? 'added' : !after ? 'removed' : 'changed';
            return [
              `${feature}: ${kind}${fields.length ? ` (${fields.join(', ')})` : ''}`,
              ...warnings.map(
                ({ ruleId, effect }) => `  warning: rule ${ruleId} ${effects[effect]}`,
              ),
            ];
          }),
          `${changes.length + segments.length} changed`,
        ),
      };
    },
  },
  simulate: {
    usage: 'simulate <manifest> <old> <new> --contexts <file> [--now <ms>]',
    count: [3, 3],
    needs: ['contexts'],
    may: ['now'],
    async run([manifest, old, next], { contexts: file = '', now }) {
      const definitions = await manifestFrom(manifest);
      const [before, after] = [old, next].map((path) => configFrom(definitions, path));
      const list = present(readJson(file), file);
      if (!Array.isArray(list) || !list.length)
        throw new Refusal(`${file} must contain a list of at least one context`);
      const { contexts, nowMs } = timed(list, now);
      // Without an environment in the first context, simulate() evaluates nothing.
      if (contexts[0].environment !== after.environment)
        throw new Refusal(`The contexts in ${file} must name the environment of ${next}`);
      const tenants = tenantsOf(contexts, after);
      const changes = simulate(
        definitions,
        after.project,
        contexts,
        { config: before, tenants },
        { config: after, tenants },
      );
      return {
        json: { ...(nowMs === undefined ? {} : { nowMs }), contexts: contexts.length, changes },
        text: lines(
          nowMs === undefined ? undefined : timeLine(nowMs, now),
          ...changes.map(({ context, feature, before: was, after: is }) => {
            const [from, to] = [was, is].map(
              ({ value, reason }) => `${JSON.stringify(value)} (${reason})`,
            );
            return `context ${context}, ${feature}: ${from} -> ${to}`;
          }),
          `${changes.length} decisions changed for ${contexts.length} contexts`,
        ),
      };
    },
  },
  publish: {
    usage:
      'publish <manifest> <draft> --to <file> --expect <revision> [--lift-kill-switch <feature>]...',
    count: [2, 2],
    needs: ['to', 'expect'],
    may: ['lift-kill-switch'],
    async run([manifest, file], { to = '', expect, 'lift-kill-switch': lifted = [] }) {
      const expected = whole('expect', expect);
      const definitions = await manifestFrom(manifest);
      const input = present(readJson(file), file);
      // A draft made from a published file may still say what that file restored.
      const { rollbackOf: _, ...draft } = Object(input) as FeatureConfig;
      const archived = change(to, expected, (current) => {
        const text = document(definitions, draft, expected + 1, file);
        if (
          current &&
          (current.project !== draft.project || current.environment !== draft.environment)
        )
          throw new Refusal(`${file} is for another project or environment than ${to}`);
        const kept = kills(draft);
        // Ending a kill switch earlier lifts it too.
        const dropped = [...kills(current)]
          .filter(([feature, end]) => (kept.get(feature) ?? 0) < end)
          .map(([feature]) => feature);
        const silent = dropped.filter((feature) => !lifted.includes(feature));
        if (silent.length)
          throw new Refusal(
            `${file} drops kill switches that are in effect: ${silent.join(', ')}. Add them to the draft, or name each with --lift-kill-switch.`,
          );
        const idle = lifted.filter((feature) => !dropped.includes(feature));
        if (idle.length)
          throw new Refusal(`${file} does not lift a kill switch of: ${idle.join(', ')}`);
        return text;
      });
      return changed({ revision: expected + 1 }, to, archived);
    },
  },
  rollback: {
    usage: 'rollback <manifest> <file> --to-revision <n> --expect <revision>',
    count: [2, 2],
    needs: ['to-revision', 'expect'],
    async run([manifest, file], { 'to-revision': to, expect }) {
      const [wanted, expected] = [whole('to-revision', to), whole('expect', expect)];
      if (wanted < 1 || wanted >= expected)
        throw new Refusal('--to-revision must be earlier than --expect', [], 2);
      const definitions = await manifestFrom(manifest);
      const archived = change(file, expected, (current, earlier) => {
        const old = earlier(wanted);
        if (!old) throw new Refusal(`Revision ${wanted} is not in the history of ${file}`);
        const killed = kills(current);
        // Older builds may still have these features, so somebody has to decide.
        const undefinedNames = [...killed.keys()].filter(
          (name) => !Object.hasOwn(definitions.features, name),
        );
        if (undefinedNames.length)
          throw new Refusal(
            `Kill switches are in effect for features that ${manifest} does not define: ${undefinedNames.join(', ')}. First publish a draft that names each with --lift-kill-switch.`,
          );
        const names = new Set([...Object.keys(old.features), ...killed.keys()]);
        const features = Object.fromEntries(
          [...names].map((name) => {
            const policy = Object.hasOwn(old.features, name) ? old.features[name] : {};
            const { killSwitch: _, killSwitchUntilMs: __, ...rest } = Object(policy);
            const end = killed.get(name);
            return [
              name,
              {
                ...rest,
                ...(end === undefined ? {} : { killSwitch: true }),
                ...(end === undefined || end === Number.POSITIVE_INFINITY
                  ? {}
                  : { killSwitchUntilMs: end }),
              },
            ];
          }),
        );
        // The policies refer to the segments of their time.
        const { segments: _segments, ...rest } = Object(current) as FeatureConfig;
        const { segments } = old;
        // Everything else, such as the expiry, stays as it is now.
        return document(
          definitions,
          {
            ...rest,
            schemaVersion: segments ? 2 : 1,
            ...(segments ? { segments } : {}),
            features,
            rollbackOf: wanted,
          },
          expected + 1,
          `Revision ${wanted} of ${file}`,
        );
      });
      return changed({ revision: expected + 1, rollbackOf: wanted }, file, archived);
    },
  },
  stale: {
    usage: 'stale <manifest> [config] [--now <ms>]',
    count: [1, 2],
    may: ['now'],
    async run([manifest, file], { now }) {
      const nowMs = given(now) ?? Date.now();
      const definitions = await manifestFrom(manifest);
      const config = file === undefined ? undefined : configFrom(definitions, file);
      const features = staleFeatures(definitions, nowMs, config);
      return {
        json: { nowMs, features },
        text: lines(
          timeLine(nowMs, now),
          ...features.map(
            ({ feature, owner, reasons }) =>
              `${feature}${owner === undefined ? '' : ` (${owner})`}: ${reasons.join(', ')}`,
          ),
          `${features.length} may need attention`,
        ),
      };
    },
  },
  doctor: {
    usage: 'doctor',
    count: [0, 0],
    run() {
      const typescript = Boolean(
        (process.features as { typescript?: unknown }).typescript ?? process.versions.bun,
      );
      let publishing = 'yes';
      try {
        const directory = mkdtempSync('.joinbud-check-');
        try {
          const file = join(directory, 'check.json');
          for (const revision of [1, 2])
            change(file, revision - 1, () => JSON.stringify({ revision, features: {} }));
        } finally {
          rmSync(directory, { recursive: true, force: true });
        }
      } catch (error) {
        publishing = `no (${(error as NodeJS.ErrnoException).code ?? 'unknown'})`;
      }
      const json = { runtime: process.version, typescript, publishing: publishing === 'yes' };
      const text = lines(
        `Runtime: ${process.version}`,
        `Loads .ts manifests: ${typescript ? 'yes' : 'no, use .json, .js or .mjs'}`,
        `Can publish in this directory: ${publishing}`,
      );
      if (!json.publishing) throw new Refusal(text);
      return { json, text };
    },
  },
  generate: {
    usage: 'generate <manifest>',
    count: [1, 1],
    async run([manifest]) {
      const json = await manifestFrom(manifest);
      return { json, text: canonicalJson(json) };
    },
  },
};

const effects = {
  reassigns: 'assigns everyone anew',
  moves: 'gives some people another value',
  shrinks: 'takes the value from some people',
};

const usage = `Usage: joinbud gate <command> [--json]\n\n${Object.values(commands)
  .map((command) => `  ${command.usage}`)
  .join('\n')}`;

async function run(argv: string[]): Promise<Output> {
  const [name = '', ...rest] = argv;
  if (name === '--help' || name === 'help') return { json: { usage }, text: usage };
  const command = Object.hasOwn(commands, name) ? commands[name] : undefined;
  if (!command) throw new Refusal(usage, [], 2);
  const wrong = (why: string) =>
    new Refusal(`${why}\nUsage: joinbud gate ${command.usage} [--json]`, [], 2);
  let parsed: { values: Values; positionals: string[] };
  try {
    parsed = parseArgs({ args: rest, options, allowPositionals: true });
  } catch (error) {
    throw wrong((error as Error).message);
  }
  const { values, positionals } = parsed;
  const { count, needs = [], may = [] } = command;
  if (positionals.length < count[0] || positionals.length > count[1])
    throw wrong('Wrong number of arguments');
  for (const option of needs) if (!values[option]) throw wrong(`--${option} is required`);
  for (const option of Object.keys(values) as Option[])
    if (option !== 'json' && !needs.includes(option) && !may.includes(option))
      throw wrong(`${name} does not take --${option}`);
  return command.run(positionals, values);
}

/** Names in a document could otherwise control the terminal. */
const printable = (text: string) => text.replace(/[^\P{Cc}\n]/gu, '?');

const argv = process.argv.slice(2);
const json = argv.includes('--json');
try {
  const output = await run(argv);
  console.log(json ? canonicalJson(output.json) : printable(output.text));
} catch (error) {
  const message = error instanceof Error ? error.message : 'Unknown failure';
  const issues = error instanceof Refusal || error instanceof FeaturesError ? error.issues : [];
  console.error(
    json
      ? canonicalJson({ error: message, issues })
      : printable(
          [message, lines(...issues.map(({ path, code }) => `  ${path || 'root'}: ${code}`))]
            .filter(Boolean)
            .join('\n'),
        ),
  );
  process.exitCode = error instanceof Refusal ? error.exitCode : 1;
}
// A manifest module may have started a timer or opened a connection, which would keep the process
// alive. The empty write waits for the output before it.
process.stdout.write('', () => process.exit());
