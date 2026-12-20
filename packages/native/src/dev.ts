import type { ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { type FSWatcher, watch } from 'node:fs';
import { mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import type { NativeDiagnostic } from './diagnostics.ts';
import type { NativeProject, PreparedProject, prepareProject } from './project.ts';

interface NativeBuild {
  generation: string;
  prepared: PreparedProject;
}

interface DevelopmentOptions {
  project: NativeProject;
  out: string;
  initial: NativeBuild;
  prepare: typeof prepareProject;
  build(project: NativeProject, prepared: PreparedProject): Promise<NativeBuild>;
  launch(generation: string, liveStyles: string): Promise<ChildProcess>;
  report(diagnostics: NativeDiagnostic[]): void;
}

function sameApplication(before: PreparedProject, after: PreparedProject) {
  return (
    Buffer.from(before.built.worker).equals(after.built.worker) &&
    before.built.compiled?.rust === after.built.compiled?.rust &&
    JSON.stringify(before.built.compute) === JSON.stringify(after.built.compute)
  );
}

export async function develop({
  project,
  out,
  initial,
  prepare,
  build,
  launch,
  report,
}: DevelopmentOptions): Promise<number> {
  const dir = await mkdtemp(join(out, 'dev-'));
  const live = join(dir, 'styles.json');
  const pending = join(dir, 'styles.next.json');
  let active: ChildProcess | undefined;
  let current = initial.prepared;
  let stopped = false;
  let changed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let updating: Promise<void> | undefined;
  let finish!: (status: number) => void;
  const finished = new Promise<number>((resolve) => {
    finish = resolve;
  });

  function stop(status: number) {
    if (stopped) return;
    stopped = true;
    finish(status);
  }

  async function attach(generation: string) {
    const child = await launch(generation, live);
    active = child;
    child.on('error', (error) => {
      if (active !== child) return;
      console.error(error.message);
      stop(1);
    });
    child.on('exit', (code) => {
      if (active === child) stop(code ?? 1);
    });
  }

  async function updateStyles(styles: PreparedProject['styles']) {
    await writeFile(pending, JSON.stringify(styles));
    await rename(pending, live);
  }

  async function closeApp() {
    const child = active;
    active = undefined;
    if (!child || child.exitCode !== null || child.signalCode !== null || !child.pid) return;
    const exit = once(child, 'exit');
    child.kill();
    await exit;
  }

  async function refresh() {
    try {
      const next = await prepare(project);
      if (stopped) return;
      if (!next.built) {
        report(next.diagnostics);
        return;
      }
      if (next.warnings.length) report(next.warnings);
      if (sameApplication(current, next)) {
        if (JSON.stringify(current.styles) !== JSON.stringify(next.styles)) {
          await updateStyles(next.styles);
          console.log('Native styles updated in the running window');
        }
      } else {
        const built = await build(project, next);
        if (stopped) return;
        await closeApp();
        await updateStyles(next.styles);
        if (!stopped) await attach(built.generation);
      }
      current = next;
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
    }
  }

  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!changed || updating || stopped) return;
      changed = false;
      updating = refresh().finally(() => {
        updating = undefined;
        if (changed && !stopped) schedule();
      });
    }, 150);
  }

  const interrupt = () => stop(0);
  let watcher: FSWatcher | undefined;
  try {
    await updateStyles(current.styles);
    await attach(initial.generation);
    // A Cargo target directory inside the project would otherwise retrigger its own build.
    const cargoTarget = process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR
      ? relative(project.root, resolve(process.env.JOINBUD_NATIVE_CARGO_TARGET_DIR))
      : undefined;
    watcher = watch(project.root, { recursive: true }, (_, filename) => {
      if (filename?.split(sep).some((part) => ['.git', '.joinbud', 'node_modules'].includes(part)))
        return;
      if (cargoTarget && (filename === cargoTarget || filename?.startsWith(cargoTarget + sep)))
        return;
      changed = true;
      schedule();
    });
    watcher.on('error', (error) => {
      console.error(error.message);
      stop(1);
    });
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', interrupt);
    // Pick up edits made while the initial Cargo build was running.
    changed = true;
    schedule();
    return await finished;
  } finally {
    stopped = true;
    clearTimeout(timer);
    watcher?.close();
    process.off('SIGINT', interrupt);
    process.off('SIGTERM', interrupt);
    await updating;
    await closeApp();
    await rm(dir, { recursive: true, force: true });
  }
}
