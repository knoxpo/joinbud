/** B-DESKTOP: the same counter-and-1,000-rows app built with Joinbud Native, Electron and Tauri.
 * Builds each variant into a macOS .app under .cache/desktop-bench, then launches each app in
 * rotated order per round and records size on disk, launch to first frame, and memory footprint
 * of every process the app owns after 10 s idle and after 100 clicks. See README.md. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  cpSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dir, '../..');
const here = import.meta.dir;
const cache = join(root, '.cache/desktop-bench');
const { values } = parseArgs({
  options: {
    runs: { type: 'string', default: '10' },
    only: { type: 'string', default: 'native,native-release,electron,tauri' },
    smoke: { type: 'boolean' },
    'skip-build': { type: 'boolean' },
  },
});
const runs = values.smoke ? 1 : Number(values.runs);
const only = values.only.split(',');
assert(process.platform === 'darwin' && process.arch === 'arm64', 'Run on macOS arm64');
assert.equal(Bun.version, '1.4.5');

const pins = {
  node: '24.17.0',
  react: '19.3.1',
  electron: '45.8.2',
  electronPackager: '20.3.1',
  tauriCli: '2.13.1',
  tauri: '2.13.1',
  tauriBuild: '2.8.1',
};
const scenario = {
  name: 'b-desktop/1',
  rows: 1000,
  clicks: 100,
  clickIntervalMs: 10,
  clicksStartAfterMountMs: 12_000,
  idleSampleAfterPaintMs: 10_000,
  settleAfterClicksMs: 2_000,
  window: '480x640',
  rounds: runs,
  warmupLaunches: 1,
  memory: 'footprint(1) phys_footprint summed over the app process tree',
  pins,
};

const sh = (cmd: string[], cwd = root, env: Record<string, string | undefined> = {}) => {
  const run = Bun.spawnSync(cmd, {
    cwd,
    env: { ...process.env, ...env },
    stdout: 'pipe',
    stderr: 'pipe',
  });
  assert.equal(run.exitCode, 0, `${cmd.join(' ')}\n${run.stdout}\n${run.stderr}`);
  return run.stdout.toString().trim();
};
const sha = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, Math.max(0, ms)));

// ---- Build ---------------------------------------------------------------------------------

/** The React page Electron and Tauri load, bundled once with Bun in production mode. */
function buildWeb() {
  const dir = join(cache, 'web');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'dist'), { recursive: true });
  cpSync(join(here, 'web/main.jsx'), join(dir, 'main.jsx'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ private: true, dependencies: { react: pins.react, 'react-dom': pins.react } }),
  );
  sh([process.execPath, 'install', '--ignore-scripts'], dir);
  sh(
    [
      process.execPath,
      'build',
      'main.jsx',
      '--minify',
      '--production',
      '--outfile',
      'dist/main.js',
    ],
    dir,
  );
  cpSync(join(here, 'web/index.html'), join(dir, 'dist/index.html'));
  return join(dir, 'dist');
}

/** `joinbud create --target native`, the benchmark App, `joinbud build`; the .app mirrors the
 * Orders Desk installer: a launcher, the GPUI host, Node, the worker and the compiled styles. */
function buildNative() {
  const cli = process.env.JOINBUD_CLI ?? join(root, 'target/debug/joinbud');
  const app = join(cache, 'native-app');
  rmSync(app, { recursive: true, force: true });
  mkdirSync(cache, { recursive: true });
  sh([cli, 'create', app, '--target', 'native'], cache);
  cpSync(join(here, 'native/App.tsx'), join(app, 'src/App.tsx'));
  sh([process.execPath, 'install', '--ignore-scripts'], app);
  sh([cli, 'build'], app);
  const { generation } = JSON.parse(
    readFileSync(join(app, '.joinbud/native/current.json'), 'utf8'),
  );
  const built = join(app, '.joinbud/native', generation);
  const manifest = JSON.parse(readFileSync(join(built, 'manifest.json'), 'utf8'));
  assert.deepEqual(manifest.runtime, { name: 'node', version: pins.node });
  // The same host crate and lockfile, built with Cargo's release profile.
  const releaseTarget = join(cache, 'native-release-target');
  sh(
    ['cargo', 'build', '--release', '--locked', '--target-dir', releaseTarget],
    join(app, 'node_modules/@joinbud/native/host'),
  );
  const node = sh(['/bin/sh', '-c', 'command -v node']);
  assert.equal(sh([node, '--version']), `v${pins.node}`);
  const bundle = (name: string, host: string) => {
    const contents = join(cache, `${name}/Joinbud Bench.app/Contents`);
    rmSync(join(cache, name), { recursive: true, force: true });
    mkdirSync(join(contents, 'MacOS'), { recursive: true });
    mkdirSync(join(contents, 'Resources/runtime/bin'), { recursive: true });
    cpSync(host, join(contents, 'Resources/joinbud-native-host'));
    cpSync(node, join(contents, 'Resources/runtime/bin/node'));
    for (const file of ['worker.cjs', 'styles.json'])
      cpSync(join(built, file), join(contents, 'Resources', file));
    writeFileSync(
      join(contents, 'MacOS/JoinbudBench'),
      `#!/bin/sh\nset -eu\nresources=$(cd -- "$(dirname -- "$0")/../Resources" && pwd -P)\nunset NODE_OPTIONS NODE_PATH\nexport JOINBUD_NATIVE_WINDOW_SIZE=${scenario.window}\nexec "$resources/joinbud-native-host" "$resources/runtime/bin/node" "$resources/worker.cjs" "" "$resources/styles.json"\n`,
      { mode: 0o755 },
    );
    writeFileSync(join(contents, 'Info.plist'), plist('dev.joinbud.bench.native', 'JoinbudBench'));
    sh([
      '/usr/bin/codesign',
      '--force',
      '--sign',
      '-',
      '--timestamp=none',
      join(contents, 'Resources/joinbud-native-host'),
    ]);
    sh(['/usr/bin/codesign', '--force', '--sign', '-', '--timestamp=none', join(contents, '..')]);
    return join(contents, '..');
  };
  return {
    native: bundle('native', join(built, 'joinbud-native-host')),
    'native-release': bundle('native-release', join(releaseTarget, 'release/joinbud-native-host')),
    nodeSha256: sha(readFileSync(node)),
    hostProfile: manifest.profile,
  };
}

function plist(id: string, executable: string) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>${id}</string>
  <key>CFBundleName</key><string>Joinbud Bench</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleExecutable</key><string>${executable}</string>
  <key>CFBundleShortVersionString</key><string>0.0.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict></plist>
`;
}

/** npm installs the pinned Electron (which downloads its binary), @electron/packager makes the .app. */
function buildElectron(web: string) {
  const dir = join(cache, 'electron');
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(here, 'electron'), dir, { recursive: true });
  // Generated here: benchmarks/records.ts treats every JSON file under benchmarks/ as a dataset.
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'desktop-bench-electron',
      version: '0.0.0',
      private: true,
      main: 'main.cjs',
      devDependencies: { '@electron/packager': pins.electronPackager, electron: pins.electron },
    }),
  );
  cpSync(web, join(dir, 'web'), { recursive: true });
  sh(['npm', 'install', '--no-audit', '--no-fund', '--save-exact'], dir);
  sh(
    [
      'npx',
      '--no-install',
      'electron-packager',
      '.',
      'ElectronBench',
      '--platform=darwin',
      '--arch=arm64',
      '--asar',
      '--out=out',
      '--overwrite',
      '--ignore=^/out$',
    ],
    dir,
  );
  return join(dir, 'out/ElectronBench-darwin-arm64/ElectronBench.app');
}

/** The pinned Tauri CLI builds the release .app bundle; Cargo fetches the pinned crates. */
function buildTauri() {
  const dir = join(cache, 'tauri');
  rmSync(dir, { recursive: true, force: true });
  cpSync(join(here, 'tauri'), dir, { recursive: true });
  writeFileSync(
    join(dir, 'tauri.conf.json'),
    JSON.stringify({
      productName: 'Desktop Bench Tauri',
      version: '0.0.0',
      identifier: 'dev.joinbud.bench.tauri',
      build: { frontendDist: '../web/dist' },
      app: {
        withGlobalTauri: true,
        windows: [{ title: 'Desktop benchmark', width: 480, height: 640 }],
        security: { csp: null },
      },
      bundle: { active: true, targets: ['app'] },
    }),
  );
  sh(['npx', '--yes', `@tauri-apps/cli@${pins.tauriCli}`, 'build', '--bundles', 'app'], dir);
  return join(dir, 'target/release/bundle/macos/Desktop Bench Tauri.app');
}

// ---- Measure -------------------------------------------------------------------------------

const marks = {
  native: {
    paint: /^gpui render: .*text=\["Counter: 0/,
    clicked: /^bench:clicked$/,
    frame: /^gpui render: .*text=\["Counter: 100Increment/,
  },
  web: { paint: /^bench:paint$/, clicked: /^bench:clicked$/, frame: /^bench:frame$/ },
};

function appSize(app: string) {
  let bytes = 0,
    files = 0;
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else {
        bytes += lstatSync(path).size;
        files++;
      }
    }
  };
  walk(app);
  const diskKiB = Number(sh(['du', '-sk', app]).split('\t')[0]);
  return { bytes, files, diskKiB };
}

function processTable() {
  return sh(['ps', '-axo', 'pid=,ppid=,rss=,comm='])
    .split('\n')
    .map((line) => {
      const [pid, ppid, rss, ...comm] = line.trim().split(/\s+/);
      return { pid: Number(pid), ppid: Number(ppid), rssKiB: Number(rss), comm: comm.join(' ') };
    });
}

/** The app's process tree, plus WebKit XPC processes (launchd children) that appeared with it. */
function appProcesses(rootPid: number, webkitBefore: Set<number> | null) {
  const table = processTable();
  const owned = new Set([rootPid]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const p of table)
      if (owned.has(p.ppid) && !owned.has(p.pid)) {
        owned.add(p.pid);
        grew = true;
      }
  }
  if (webkitBefore)
    for (const p of table)
      if (p.comm.includes('com.apple.WebKit') && !webkitBefore.has(p.pid)) owned.add(p.pid);
  return table.filter((p) => owned.has(p.pid));
}

function webkitPids() {
  return new Set(
    processTable()
      .filter((p) => p.comm.includes('com.apple.WebKit'))
      .map((p) => p.pid),
  );
}

function memory(procs: ReturnType<typeof appProcesses>) {
  const out = sh([
    'footprint',
    '-f',
    'bytes',
    '--noCategories',
    ...procs.map((p) => String(p.pid)),
  ]);
  const footprints = [...out.matchAll(/\[(\d+)\]:.*?Footprint: (\d+) B/g)].map(
    ([, pid, bytes]) => ({ pid: Number(pid), bytes: Number(bytes) }),
  );
  assert.equal(footprints.length, procs.length, out);
  return {
    footprintBytes: footprints.reduce((sum, f) => sum + f.bytes, 0),
    rssBytes: procs.reduce((sum, p) => sum + p.rssKiB * 1024, 0),
    processes: procs.map((p) => ({
      comm: p.comm.split('/').at(-1),
      footprintBytes: footprints.find((f) => f.pid === p.pid)?.bytes,
    })),
  };
}

async function launch(variant: Variant) {
  const webkitBefore = variant.name === 'tauri' ? webkitPids() : null;
  const kind = variant.name.startsWith('native') ? marks.native : marks.web;
  const seen: Record<string, number> = {};
  const waiters: Record<string, () => void> = {};
  const until = (mark: 'paint' | 'clicked', ms: number) =>
    seen[mark] !== undefined
      ? Promise.resolve()
      : Promise.race([
          new Promise<void>((r) => (waiters[mark] = r)),
          sleep(ms).then(() => {
            throw new Error(`${variant.name}: no ${mark} within ${ms} ms`);
          }),
        ]);
  const env = variant.name.startsWith('native')
    ? { ...process.env, JOINBUD_NATIVE_TRACE: '1' }
    : process.env;
  const start = performance.now();
  const child = Bun.spawn([variant.executable], { env, stdout: 'pipe', stderr: 'pipe' });
  const read = async (stream: ReadableStream<Uint8Array<ArrayBuffer>>) => {
    let buffer = '';
    for await (const chunk of stream.pipeThrough(new TextDecoderStream())) {
      const lines = (buffer + chunk).split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        for (const mark of ['paint', 'clicked', 'frame'] as const)
          if (seen[mark] === undefined && kind[mark].test(line)) {
            seen[mark] = performance.now() - start;
            waiters[mark]?.();
          }
      }
    }
  };
  const streams = Promise.all([read(child.stdout), read(child.stderr)]);
  try {
    await until('paint', 30_000);
    await sleep(start + seen.paint + scenario.idleSampleAfterPaintMs - performance.now());
    const idle = memory(appProcesses(child.pid, webkitBefore));
    await until('clicked', 30_000);
    await sleep(scenario.settleAfterClicksMs);
    const clicked = memory(appProcesses(child.pid, webkitBefore));
    // Frames stop while macOS keeps the window occluded; whether the count-100 frame drew is kept.
    return {
      paintMs: seen.paint,
      clickedMs: seen.clicked,
      finalFrameMs: seen.frame ?? null,
      idle,
      clicked,
    };
  } finally {
    for (const p of appProcesses(child.pid, webkitBefore).toReversed()) {
      try {
        process.kill(p.pid, 'SIGTERM');
      } catch {}
    }
    await child.exited;
    await streams;
    await sleep(1_000);
  }
}

// ---- Run -----------------------------------------------------------------------------------

interface Variant {
  name: string;
  app: string;
  executable: string;
}
const executables: Record<string, string> = {
  native: 'Contents/MacOS/JoinbudBench',
  'native-release': 'Contents/MacOS/JoinbudBench',
  electron: 'Contents/MacOS/ElectronBench',
  tauri: 'Contents/MacOS/desktop-bench-tauri',
};
const apps: Record<string, string> = {
  native: join(cache, 'native/Joinbud Bench.app'),
  'native-release': join(cache, 'native-release/Joinbud Bench.app'),
  electron: join(cache, 'electron/out/ElectronBench-darwin-arm64/ElectronBench.app'),
  tauri: join(cache, 'tauri/target/release/bundle/macos/Desktop Bench Tauri.app'),
};
const built: Record<string, unknown> = {};
if (!values['skip-build']) {
  if (only.some((v) => v.startsWith('native'))) Object.assign(built, buildNative());
  const web = only.some((v) => v === 'electron' || v === 'tauri') ? buildWeb() : '';
  if (only.includes('electron')) buildElectron(web);
  if (only.includes('tauri')) buildTauri();
}
const variants: Variant[] = only.map((name) => ({
  name,
  app: apps[name],
  executable: join(apps[name], executables[name]),
}));

const versions = {
  bun: Bun.version,
  node: sh(['node', '--version']),
  rustc: sh(['rustc', '--version']),
  macOS: sh(['sw_vers', '-productVersion']),
  macOSBuild: sh(['sw_vers', '-buildVersion']),
  ...(only.includes('electron') && {
    electron: JSON.parse(
      readFileSync(join(cache, 'electron/node_modules/electron/package.json'), 'utf8'),
    ).version,
  }),
  ...(only.includes('tauri') && {
    tauri: sh([
      'cargo',
      'tree',
      '--depth',
      '0',
      '-p',
      'tauri',
      '--manifest-path',
      join(cache, 'tauri/Cargo.toml'),
    ]).split(' ')[1],
  }),
};
const hardware = {
  cpu: sh(['sysctl', '-n', 'machdep.cpu.brand_string']),
  memoryBytes: Number(sh(['sysctl', '-n', 'hw.memsize'])),
  power: sh(['pmset', '-g', 'ps']).split('\n')[0],
};
const sizes = Object.fromEntries(variants.map((v) => [v.name, appSize(v.app)]));

const firstLaunch: Record<string, unknown> = {};
for (const v of variants) {
  console.log(`warm-up ${v.name}`);
  firstLaunch[v.name] = await launch(v);
}
const raw: (Awaited<ReturnType<typeof launch>> & {
  round: number;
  variant: string;
  order: string[];
})[] = [];
for (let round = 1; round <= runs; round++) {
  const order = variants.map((_, i) => variants[(i + round - 1) % variants.length]);
  for (const v of order) {
    const sample = await launch(v);
    raw.push({ round, variant: v.name, order: order.map((o) => o.name), ...sample });
    console.log(
      `round ${round} ${v.name}: paint ${sample.paintMs.toFixed(0)} ms, idle ${(sample.idle.footprintBytes / 2 ** 20).toFixed(1)} MiB, clicked ${(sample.clicked.footprintBytes / 2 ** 20).toFixed(1)} MiB, final frame ${sample.finalFrameMs !== null}`,
    );
  }
}

export function quartiles(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const at = (p: number) => {
    const position = (sorted.length - 1) * p,
      low = Math.floor(position);
    return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low);
  };
  return { q1: at(0.25), median: at(0.5), q3: at(0.75) };
}
const summaries = Object.fromEntries(
  variants.map((v) => {
    const rows = raw.filter((r) => r.variant === v.name);
    return [
      v.name,
      {
        sizeBytes: sizes[v.name].bytes,
        paintMs: quartiles(rows.map((r) => r.paintMs)),
        idleFootprintBytes: quartiles(rows.map((r) => r.idle.footprintBytes)),
        clickedFootprintBytes: quartiles(rows.map((r) => r.clicked.footprintBytes)),
        idleRssBytes: quartiles(rows.map((r) => r.idle.rssBytes)),
        clickedRssBytes: quartiles(rows.map((r) => r.clicked.rssBytes)),
        finalFrameRuns: rows.filter((r) => r.finalFrameMs !== null).length,
      },
    ];
  }),
);

const inputs = [
  'benchmarks/desktop/run.ts',
  'benchmarks/desktop/native/App.tsx',
  'benchmarks/desktop/web/main.jsx',
  'benchmarks/desktop/web/index.html',
  'benchmarks/desktop/electron/main.cjs',
  'benchmarks/desktop/tauri/Cargo.toml',
  'benchmarks/desktop/tauri/src/main.rs',
  'packages/native/host/Cargo.lock',
  'packages/native/host/src/main.rs',
];
const report = {
  scenario,
  scenarioSha256: sha(JSON.stringify(scenario)),
  date: new Date().toISOString(),
  source: {
    gitHead: sh(['git', 'rev-parse', 'HEAD']),
    dirtyInputs: sh(['git', 'status', '--porcelain', '--', ...inputs])
      .split('\n')
      .filter(Boolean),
    sourceSha256: Object.fromEntries(
      inputs.map((path) => [path, sha(readFileSync(join(root, path)))]),
    ),
  },
  hardware,
  versions,
  build: built,
  sizes,
  firstLaunch,
  raw,
  summaries,
};
mkdirSync(join(root, 'test-results'), { recursive: true });
const out = join(
  root,
  values.smoke ? 'test-results/desktop-smoke.json' : 'test-results/desktop.json',
);
writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
console.log(`Wrote ${out}`);
for (const [name, s] of Object.entries(summaries))
  console.log(
    `${name}: size ${(s.sizeBytes / 2 ** 20).toFixed(1)} MiB, paint ${s.paintMs.median.toFixed(0)} ms, idle ${(s.idleFootprintBytes.median / 2 ** 20).toFixed(1)} MiB, after clicks ${(s.clickedFootprintBytes.median / 2 ** 20).toFixed(1)} MiB`,
  );
