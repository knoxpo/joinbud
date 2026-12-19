import { batch, computed, signal } from '@joinbud/signals';
import type { StandardSchemaV1 } from '@standard-schema/spec';
import type {
  FormActions,
  FormIssue,
  FormOptions,
  FormSnapshot,
  FormStatus,
  NodeFor,
  ServerIssue,
  ValidationOptions,
  ValidationResult,
} from './contracts.js';
import { ruleInputs, rules, type Shape, type ValueOf } from './shapes.js';
import {
  type Context,
  capture,
  dispose,
  immutable,
  live,
  locked,
  make,
  restoreTree,
  type State,
  validateSaved,
} from './tree.js';

export { array } from './array.js';
export type {
  ArrayControls,
  EditOptions,
  FormActions,
  FormIssue,
  FormNode,
  FormOptions,
  FormSnapshot,
  FormStatus,
  NodeFor,
  ServerIssue,
  ValidationOptions,
  ValidationResult,
} from './contracts.js';
export type {
  ChoiceEntry,
  ChoiceOption,
  ChoiceProvider,
  ChoiceSource,
  DateFormat,
  FieldFormat,
  FieldKind,
  FieldUI,
  FieldUIFor,
  FormatResult,
  MatrixAxes,
  MatrixSource,
  MatrixValue,
} from './presentation.js';
export {
  field,
  group,
  nullable,
  type OptionDataOf,
  record,
  type Shape,
  subform,
  tuple,
  type ValueOf,
  validateWith,
  variant,
} from './shapes.js';

interface Job {
  node: State;
  schema: StandardSchemaV1;
  path: PropertyKey[];
  primary: boolean;
}
type Halt = 'cancelled' | 'superseded' | 'timeout';
interface Running {
  stop: (reason: Halt) => void;
}

// `path` is a shared stack that is only valid during `visit`; copy it before retaining it.
function walk(
  node: State,
  visit: (n: State, path: readonly PropertyKey[]) => void,
  path: PropertyKey[] = [],
) {
  visit(node, path);
  const ordered = node.shape.kind === 'array' || node.shape.kind === 'tuple',
    transparent = node.shape.kind === 'nullable' || node.shape.kind === 'variant';
  for (const child of node.children.peek()) {
    if (transparent) walk(child.node, visit, path);
    else {
      path.push(ordered ? Number(child.key) : child.key);
      walk(child.node, visit, path);
      path.pop();
    }
  }
}

const INPUT_DRAFT_CODE = 'input.draft';

function pathOf(node: State): readonly PropertyKey[] {
  const path: PropertyKey[] = [];
  for (let child = node; child.parent; child = child.parent) {
    const parent = child.parent;
    const { kind } = parent.shape;
    if (kind === 'nullable' || kind === 'variant') continue;
    const key = parent.children.peek().find((entry) => entry.node === child)?.key;
    if (key !== undefined) path.push(kind === 'array' || kind === 'tuple' ? Number(key) : key);
  }
  return Object.freeze(path.reverse());
}

/** Construct a form whose submit value has the same type as its editable value.
 * @typeParam S - Structure that determines recursive values and controls.
 * @param options - Structure, fresh initial data and optional validation policy.
 * @returns The independently owned form and its submission operations. */
export function form<S extends Shape<unknown>>(
  options: FormOptions<S, ValueOf<S>> & { schema?: undefined },
): NodeFor<S> & FormActions<ValueOf<S>, ValueOf<S>>;
/** Construct a form with a Standard Schema transform for submission.
 * @typeParam S - Structure that determines recursive values and controls.
 * @typeParam O - Output of the supplied validation schema.
 * @param options - Editable form definition and required transformation schema.
 * @returns The form whose save callback accepts the validated output. */
export function form<S extends Shape<unknown>, O>(
  options: FormOptions<S, O> & { schema: StandardSchemaV1<ValueOf<S>, O> },
): NodeFor<S> & FormActions<O, ValueOf<S>>;
export function form<S extends Shape<unknown>, O = ValueOf<S>>(
  options: FormOptions<S, O>,
): NodeFor<S> & FormActions<O, ValueOf<S>> {
  let active = false,
    revision = 0,
    running: Running | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const submitting = signal(false);
  let rootSchema = options.schema;
  let stopSave: (() => void) | undefined;
  const ruleStops = new Map<State, () => void>();
  // Status sweeps visit only these nodes instead of the whole tree. Invariant: every live node
  // outside `flagged` has 'valid' status and no issues; `ruleNodes` holds nodes with own rules.
  const flagged = new Set<State>(),
    ruleNodes = new Set<State>();
  function attachRules(n: State) {
    if (rules.has(n.shape)) ruleNodes.add(n);
    const inputs = ruleInputs.get(n.shape);
    if (!active || !inputs?.length || ruleStops.has(n)) return;
    const cleanups: (() => void)[] = [];
    const stop = () => {
      for (const cleanup of cleanups) cleanup();
      n.stops?.delete(stop);
      ruleStops.delete(n);
    };
    try {
      for (const input of inputs) cleanups.push(computed(input).subscribe(() => batch(edit)));
    } catch (error) {
      stop();
      throw error;
    }
    n.stops ??= new Set();
    n.stops.add(stop);
    ruleStops.set(n, stop);
  }
  const ctx: Context = {
    prefix: crypto.randomUUID(),
    sequence: 0,
    count: 0,
    maxNodes: options.maxNodes ?? 10000,
    maxDepth: options.maxDepth ?? 64,
    edit,
    blur,
    attachRules,
  };
  if (
    !Number.isSafeInteger(ctx.maxNodes) ||
    ctx.maxNodes < 1 ||
    !Number.isSafeInteger(ctx.maxDepth) ||
    ctx.maxDepth < 0
  )
    throw Error('Invalid form structure limits');
  if (
    options.debounceMs !== undefined &&
    (!Number.isFinite(options.debounceMs) || options.debounceMs < 0)
  )
    throw Error('Invalid validation debounce');
  function inspect(snapshot: FormSnapshot) {
    if (snapshot.version !== 1) throw Error('Unsupported form snapshot version');
    return [
      validateSaved(options.structure, snapshot.current, ctx),
      validateSaved(options.structure, snapshot.baseline, ctx),
    ] as const;
  }
  const initial = options.snapshot ? inspect(options.snapshot) : undefined;
  const root = make(
    ctx,
    options.structure,
    initial ? initial[0].value : immutable(options.initialValue()),
    undefined,
    initial?.[0],
  );
  function cancelTimer() {
    clearTimeout(timer);
    timer = undefined;
  }
  let server: { node: State; issue: FormIssue; value: unknown; clearOnEdit: boolean }[] = [];
  // The node an issue path names, found by descending from the root. Nullable and variant
  // nodes add no path segment, so a path resolves to the innermost of them, as `walk` reports.
  function locate(path: readonly PropertyKey[]): State | undefined {
    const inner = (node: State) => {
      let current = node;
      while (current.shape.kind === 'nullable' || current.shape.kind === 'variant') {
        const only = current.children.peek()[0];
        if (!only) break;
        current = only.node;
      }
      return current;
    };
    let node = inner(root);
    for (const segment of path) {
      if (typeof segment === 'symbol') return undefined;
      const key = String(segment);
      const children = node.children.peek();
      const ordered = node.shape.kind === 'array' || node.shape.kind === 'tuple';
      // Ordered children are keyed by their index, so the key is the position.
      const child = ordered ? children[Number(key)] : children.find((c) => c.key === key);
      if (!child || child.key !== key) return undefined;
      node = inner(child.node);
    }
    return node;
  }
  function draftIssues(node: State) {
    const editors = ctx.drafts?.get(node);
    if (!editors || !node.alive || node.api.disabled.peek()) return undefined;
    let issues: FormIssue[] | undefined;
    let path: readonly PropertyKey[] | undefined;
    for (const { message } of editors) {
      if (message === undefined) continue;
      issues ??= [];
      path ??= pathOf(node);
      issues.push({
        source: 'validator',
        code: INPUT_DRAFT_CODE,
        message,
        path,
        nodeId: node.api.id,
        revision,
      });
    }
    return issues;
  }
  function publishIssues(node: State, local: readonly FormIssue[]) {
    const previous = node.issues.peek();
    const drafts = draftIssues(node);
    if (!local.length && !previous.length && !server.length && !drafts) return false;
    const all = [...local, ...server.filter((s) => s.node === node).map((s) => s.issue)];
    if (drafts) all.push(...drafts);
    if (all.length) flagged.add(node);
    if (previous.length !== all.length || all.some((v, i) => v !== previous[i]))
      node.issues.set(Object.freeze(all));
    return drafts !== undefined;
  }
  function settle(n: State, status: FormStatus) {
    if (status !== 'valid') flagged.add(n);
    if (n.validation.peek() !== status) n.validation.set(status);
  }
  // Root first, then every node that may hold non-default status. Equivalent to visiting the
  // whole tree, because resetting or settling any other node to 'valid' with no issues is a no-op.
  function candidates(extra: Iterable<State> = []) {
    const nodes = new Set<State>([root]);
    for (const group of [flagged, ruleNodes])
      for (const n of group) {
        if (n.alive) nodes.add(n);
        else group.delete(n);
      }
    if (ctx.drafts) for (const n of ctx.drafts.keys()) nodes.add(n);
    for (const n of extra) if (n.alive) nodes.add(n);
    return nodes;
  }
  function serverErrors(
    issues: readonly ServerIssue[],
    policy: 'relevant-edit' | 'successful-submit' = 'relevant-edit',
  ) {
    live(root);
    const previous = server;
    server = issues.map((raw) => {
      const path = raw.path ?? [],
        node = locate(path) ?? root;
      return {
        node,
        issue: {
          source: 'server',
          code: raw.code ?? 'server.issue',
          message: raw.message,
          path: Object.freeze([...path]),
          revision,
          nodeId: node.api.id,
        },
        value: node.value.peek(),
        clearOnEdit: node !== root && policy === 'relevant-edit',
      };
    });
    batch(() => {
      for (const node of new Set([...previous, ...server].map((s) => s.node)))
        if (node.alive)
          publishIssues(
            node,
            node.issues
              .peek()
              .filter(
                (issue) =>
                  issue.source !== 'server' &&
                  !(issue.source === 'validator' && issue.code === INPUT_DRAFT_CODE),
              ),
          );
    });
  }
  function resetValidation() {
    const nodes = candidates();
    flagged.clear();
    for (const n of nodes) {
      const draftInvalid = publishIssues(n, []);
      const needsValidation = (n === root && rootSchema) || rules.has(n.shape);
      settle(n, draftInvalid ? 'invalid' : needsValidation ? 'unvalidated' : 'valid');
    }
  }
  function schedule() {
    cancelTimer();
    timer = setTimeout(() => {
      timer = undefined;
      // A submit already validates these exact values. A blur or change timer firing
      // meanwhile would supersede that run and silently drop the save.
      if (active && root.alive && !submitting.peek()) void validate();
    }, options.debounceMs ?? 0);
  }
  function edit() {
    revision++;
    server = server.filter(
      (s) => s.node.alive && (!s.clearOnEdit || s.node.value.peek() === s.value),
    );
    running?.stop('superseded');
    resetValidation();
    if (active && options.mode === 'change') schedule();
  }
  function blur() {
    if (active && options.mode === 'blur') schedule();
  }
  batch(resetValidation);
  if (initial) restoreTree(root, ...initial);

  async function validate(
    opts: ValidationOptions = {},
    forSubmit = false,
  ): Promise<ValidationResult<O>> {
    live(root);
    cancelTimer();
    const timeout = opts.timeoutMs ?? 10000;
    if (!Number.isFinite(timeout) || timeout <= 0) throw Error('Invalid validation timeout');
    running?.stop('superseded');
    if (opts.abortSignal?.aborted) return { status: 'cancelled' };
    const version = revision;
    const jobs: Job[] = [];
    if (ruleNodes.size)
      walk(root, (node, path) => {
        const schemas = rules.get(node.shape);
        if (schemas && !node.api.disabled.peek())
          for (const schema of schemas)
            jobs.push({ node, path: [...path], schema, primary: false });
      });
    if (rootSchema) jobs.push({ node: root, path: [], schema: rootSchema, primary: true });
    const snapshots = jobs.map((job) => job.node.value.peek());
    const remaining = new Map<State, number>();
    for (const job of jobs) remaining.set(job.node, (remaining.get(job.node) ?? 0) + 1);
    const attached = new Map<State, FormIssue[]>(),
      issues: FormIssue[] = [];
    let output = root.value.peek(),
      failed = false;
    const controller = new AbortController();
    let stop: Running['stop'] = () => {};
    const halted = new Promise<Halt>((resolve) => {
      stop = (reason) => {
        resolve(reason);
        controller.abort();
      };
    });
    const run = { stop };
    running = run;
    const owns = () =>
      root.alive && version === revision && running === run && !controller.signal.aborted;
    const abort = () => stop('cancelled');
    opts.abortSignal?.addEventListener('abort', abort, { once: true });
    const timeoutId = setTimeout(() => stop('timeout'), timeout);
    const settleNode = (n: State) => {
      const draftInvalid = publishIssues(n, attached.get(n) ?? []);
      settle(
        n,
        remaining.get(n) ? 'pending' : attached.has(n) || draftInvalid ? 'invalid' : 'valid',
      );
    };
    function issue(
      node: State,
      path: PropertyKey[],
      message: string,
      source: FormIssue['source'],
      code: string,
    ) {
      const e = {
        message,
        source,
        code,
        path: Object.freeze(path),
        nodeId: node.api.id,
        revision: version,
      };
      const group = attached.get(node) ?? [];
      group.push(e);
      attached.set(node, group);
      issues.push(e);
      settleNode(node);
    }
    try {
      batch(() => {
        for (const n of candidates()) settleNode(n);
      });
      const work = Promise.all(
        jobs.map(async (job, i) => {
          try {
            if (!owns()) return;
            const result = await job.schema['~standard'].validate(snapshots[i], {
              libraryOptions: { abortSignal: controller.signal },
            });
            if (!owns()) return;
            batch(() => {
              if (result.issues) {
                if (!result.issues.length)
                  issue(job.node, job.path, 'Schema rejected this value', 'schema', 'schema.issue');
                for (const raw of result.issues) {
                  const path = [
                    ...job.path,
                    ...(raw.path ?? []).map((k) => (typeof k === 'object' ? k.key : k)),
                  ];
                  const symbolic = path.some((k) => typeof k === 'symbol');
                  issue(
                    raw.path?.length && !symbolic ? (locate(path) ?? root) : job.node,
                    path,
                    raw.message,
                    'schema',
                    'schema.issue',
                  );
                }
              } else if (!('value' in result)) throw Error('Validator returned no result');
              else if (job.primary) output = result.value;
            });
          } catch (error) {
            if (owns()) {
              failed = true;
              issue(
                job.node,
                job.path,
                error instanceof Error ? error.message : String(error),
                'system',
                'validation.exception',
              );
            }
          } finally {
            if (owns()) {
              remaining.set(job.node, (remaining.get(job.node) ?? 1) - 1);
              settleNode(job.node);
            }
          }
        }),
      ).then(() => 'done' as const);
      const result = await Promise.race([halted, work]);
      if (!root.alive || revision !== version || running !== run) return { status: 'superseded' };
      if (result === 'cancelled' || result === 'superseded') {
        batch(resetValidation);
        return { status: result };
      }
      batch(() => {
        if (result === 'timeout') {
          failed = true;
          for (const [n, count] of remaining)
            if (count) issue(n, [], 'Validation timed out', 'system', 'validation.timeout');
        }
        remaining.clear();
        for (const n of candidates(attached.keys())) settleNode(n);
        if (ctx.drafts)
          for (const n of ctx.drafts.keys()) {
            const drafts = draftIssues(n);
            if (drafts) issues.push(...drafts);
          }
        if (issues.length) settle(root, 'invalid');
      });
      const blocking = forSubmit ? issues : [...issues, ...server.map((s) => s.issue)];
      if (blocking.length) return { status: failed ? 'failed' : 'invalid', issues: blocking };
      return { status: 'valid', value: output as O };
    } finally {
      clearTimeout(timeoutId);
      opts.abortSignal?.removeEventListener('abort', abort);
      if (running === run) running = undefined;
    }
  }
  const actions: FormActions<O, ValueOf<S>> = {
    submitting: locked(root, submitting),
    setSchema(schema) {
      live(root);
      rootSchema = schema;
      batch(edit);
    },
    setServerErrors: serverErrors,
    snapshot() {
      live(root);
      const current = validateSaved(options.structure, capture(root), ctx);
      const baseline = validateSaved(options.structure, root.base.peek(), ctx);
      return Object.freeze({ version: 1, current, baseline });
    },
    restore(snapshot) {
      live(root);
      restoreTree(root, ...inspect(snapshot));
    },
    activate() {
      live(root);
      if (active) return;
      active = true;
      try {
        walk(root, attachRules);
      } catch (error) {
        actions.deactivate();
        throw error;
      }
      if (ruleStops.size) batch(edit);
      else if (options.mode === 'change') schedule();
    },
    deactivate() {
      active = false;
      for (const stop of ruleStops.values()) stop();
      stopSave?.();
      cancelTimer();
      running?.stop('cancelled');
    },
    dispose() {
      if (!root.alive) return;
      actions.deactivate();
      dispose(root);
    },
    validate,
    async submit(save, opts) {
      live(root);
      if (submitting.peek()) return { status: 'busy' };
      const version = revision;
      submitting.set(true);
      try {
        const validated = await validate(opts, true);
        if (validated.status !== 'valid') return validated;
        if (version !== revision || !root.alive) return { status: 'superseded' };
        if (opts?.abortSignal?.aborted) return { status: 'cancelled' };
        const stopped = new Promise<'cancelled'>((resolve) => {
          stopSave = () => resolve('cancelled');
        });
        const abort = () => stopSave?.();
        opts?.abortSignal?.addEventListener('abort', abort, { once: true });
        try {
          const outcome = await Promise.race([
            stopped,
            Promise.resolve(save(validated.value)).then(() => 'saved' as const),
          ]);
          if (outcome === 'cancelled' || opts?.abortSignal?.aborted) return { status: 'cancelled' };
        } finally {
          opts?.abortSignal?.removeEventListener('abort', abort);
          stopSave = undefined;
        }
        if (version !== revision || !root.alive) return { status: 'superseded' };
        batch(() => {
          serverErrors([]);
          root.api.commitBaseline();
        });
        return validated;
      } finally {
        submitting.set(false);
      }
    },
  };
  return Object.assign(root.api, actions) as NodeFor<S> & FormActions<O, ValueOf<S>>;
}
