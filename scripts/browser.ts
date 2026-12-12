import assert from 'node:assert/strict';
import { access, mkdir, readFile } from 'node:fs/promises';
import { cpus, release, totalmem } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { type Browser, chromium, type Page } from 'playwright-core';
import { app, digest, project, startFixture } from './baseline-fixture';

const variants = ['Local', 'Store'] as const;
type Variant = (typeof variants)[number];
type Fixture = Awaited<ReturnType<typeof startFixture>>;

interface PairSample {
  pair: number;
  order: readonly Variant[];
  samplesMs: Record<Variant, number[]>;
}

const scenario = {
  version: 1,
  pairs: 30,
  clicks: 8,
  initial: 41,
  warmupClicks: 2,
  order: 'B0 first on odd-numbered pairs, B1 first on even-numbered pairs',
  workload:
    'One trusted pointer click per increment with the other counter mounted; fresh browser context per pair.',
  metric:
    'Milliseconds from capture-phase click event to expected button text observed by MutationObserver, excluding paint and automation wait.',
};

async function chromePath() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const candidates =
    process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome']
      : process.platform === 'win32'
        ? [
            join(
              process.env.ProgramFiles ?? 'C:/Program Files',
              'Google/Chrome/Application/chrome.exe',
            ),
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const path of candidates) {
    try {
      await access(path);
      return path;
    } catch {
      // Try the next known installed binary.
    }
  }
  throw new Error('Set CHROME_PATH to an installed Chrome or Chromium executable.');
}

function counter(page: Page, variant: Variant, value: number) {
  return page.getByRole('button', { name: `${variant} count ${value}`, exact: true });
}

function inspectPage(page: Page, origin: string) {
  const requests = new Set<string>();
  const failures: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') failures.push(message.text());
  });
  page.on('pageerror', (error) => failures.push(error.message));
  page.on('requestfailed', (request) =>
    failures.push(`Failed request ${request.url()}: ${request.failure()?.errorText}`),
  );
  page.on('worker', (worker) => failures.push(`Unexpected worker: ${worker.url()}`));
  page.on('request', (request) => {
    const url = new URL(request.url());
    requests.add(url.pathname);
    if (url.origin !== origin || /\.wasm$|wasm_exec(?:_node)?\.js$/i.test(url.pathname)) {
      failures.push(`Unexpected request: ${url.href}`);
    }
  });
  page.on('response', (response) => {
    if (
      response.status() >= 400 ||
      response.headers()['content-type']?.includes('application/wasm')
    ) {
      failures.push(`Unexpected response: ${response.status()} ${response.url()}`);
    }
  });
  return { requests, verify: () => assert.deepEqual(failures, [], failures.join('\n')) };
}

async function verifyBrowser(browser: Browser, fixture: Fixture) {
  for (const initial of [undefined, scenario.initial, -12]) {
    const context = await browser.newContext({ serviceWorkers: 'block' });
    try {
      const page = await context.newPage();
      const audit = inspectPage(page, fixture.origin);
      const value = initial ?? 0;
      const originals = [];
      if (initial === undefined) {
        await page.goto(fixture.origin, { waitUntil: 'networkidle' });
      } else {
        // Hold the entry module to capture DOM identity before hydration.
        let releaseScript = () => {};
        const gate = new Promise<void>((resolve) => {
          releaseScript = resolve;
        });
        await page.route('**/*.js', async (route) => {
          await gate;
          await route.continue();
        });
        try {
          await page.goto(`${fixture.origin}/ssr?initial=${initial}`, { waitUntil: 'commit' });
          for (const variant of variants)
            originals.push(await counter(page, variant, value).elementHandle());
        } finally {
          releaseScript();
        }
        await page.waitForLoadState('networkidle');
      }
      for (const [index, variant] of variants.entries()) {
        await counter(page, variant, value).click();
        await counter(page, variant, value + 1).waitFor();
        if (originals[index]) {
          assert(
            await originals[index].evaluate((button) => button.isConnected),
            'Hydration replaced the server button',
          );
        }
        if (index === 0) await counter(page, 'Store', value).waitFor();
      }
      audit.verify();
      console.log(
        `${initial === undefined ? 'CSR' : `SSR ${value} + hydration`}: both counters increment independently; requests ${[...audit.requests].sort().join(', ')}`,
      );
    } finally {
      await context.close();
    }
  }
}

async function measureClick(page: Page, variant: Variant, value: number) {
  const button = await counter(page, variant, value).elementHandle();
  assert(button);
  const probe = await button.evaluateHandle(
    (element, expected) => ({
      done: new Promise<number>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          observer.disconnect();
          reject(new Error('Expected counter update timed out'));
        }, 4000);
        let started: number;
        const observer = new MutationObserver(() => {
          if (started === undefined || element.textContent !== expected) return;
          window.clearTimeout(timer);
          observer.disconnect();
          resolve(performance.now() - started);
        });
        observer.observe(element, { subtree: true, childList: true, characterData: true });
        element.addEventListener(
          'click',
          (event) => {
            if (event.isTrusted) started = performance.now();
          },
          { capture: true, once: true },
        );
      }),
    }),
    `${variant} count ${value + 1}`,
  );
  const [duration] = await Promise.all([
    probe.evaluate((measurement) => measurement.done),
    button.click(),
  ]);
  await probe.dispose();
  await button.dispose();
  return duration;
}

function shell(program: string, args: string[]) {
  const result = Bun.spawnSync([program, ...args], {
    cwd: project,
    stdout: 'pipe',
    stderr: 'pipe',
  });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

function quartiles(values: number[]) {
  const sorted = values.toSorted((a, b) => a - b);
  const quantile = (p: number) => {
    const position = (sorted.length - 1) * p;
    const low = Math.floor(position);
    return sorted[low] + (sorted[Math.ceil(position)] - sorted[low]) * (position - low);
  };
  return { q1: quantile(0.25), median: quantile(0.5), q3: quantile(0.75) };
}

async function sourceInputs() {
  const inputs: Record<string, string> = {};
  for (const path of [
    'apps/baseline/src/Counter.tsx',
    'apps/baseline/src/client.tsx',
    'apps/baseline/src/server.tsx',
    'apps/baseline/index.html',
    'apps/baseline/vite.config.ts',
    'apps/baseline/package.json',
    'scripts/baseline-fixture.ts',
    'scripts/browser.ts',
    'package.json',
    'bun.lock',
    'Cargo.lock',
  ])
    inputs[path] = digest(await readFile(join(project, path)));
  return inputs;
}

async function runBenchmark(
  browser: Browser,
  fixture: Fixture,
  measuredInputs: Record<string, string>,
) {
  const raw: PairSample[] = [];
  let expectedOutput: string | undefined;
  for (let pair = 0; pair < scenario.pairs; pair++) {
    const context = await browser.newContext({
      serviceWorkers: 'block',
      viewport: { width: 1280, height: 800 },
    });
    try {
      const page = await context.newPage();
      const audit = inspectPage(page, fixture.origin);
      await page.goto(`${fixture.origin}/ssr?initial=${scenario.initial}`, { waitUntil: 'load' });
      const order = pair % 2 === 0 ? variants : variants.toReversed();
      const samples: Record<Variant, number[]> = { Local: [], Store: [] };
      for (const variant of order) {
        let value = scenario.initial;
        for (let k = 0; k < scenario.warmupClicks; k++)
          await counter(page, variant, value++).click();
        for (let k = 0; k < scenario.clicks; k++)
          samples[variant].push(await measureClick(page, variant, value++));
      }
      const actual = await page.getByRole('button').allTextContents();
      assert.deepEqual(
        actual,
        variants.map(
          (v) => `${v} count ${scenario.initial + scenario.warmupClicks + scenario.clicks}`,
        ),
      );
      const checksum = digest(JSON.stringify(actual));
      if (expectedOutput) assert.equal(expectedOutput, checksum);
      expectedOutput = checksum;
      audit.verify();
      raw.push({ pair: pair + 1, order, samplesMs: samples });
    } finally {
      await context.close();
    }
  }
  assert.deepEqual(await sourceInputs(), measuredInputs, 'A benchmark input changed while running');
  let power = 'unreported';
  if (process.platform === 'darwin') {
    try {
      power = shell('/usr/bin/pmset', ['-g', 'batt']).split('\n')[0];
    } catch {
      /* Power data can be unavailable from a noninteractive host. */
    }
  }
  const versions: Record<string, string> = {};
  for (const name of ['react', 'react-dom', 'vite', 'playwright-core', 'typescript']) {
    versions[name] = (
      await Bun.file(
        Bun.resolveSync(
          `${name}/package.json`,
          ['react', 'react-dom'].includes(name) ? app : project,
        ),
      ).json()
    ).version;
  }
  const report = {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    scenario,
    inputSha256: digest(JSON.stringify(scenario)),
    outputSha256: expectedOutput,
    source: {
      gitHead: shell('git', ['rev-parse', 'HEAD']),
      changedInputs: shell('git', [
        'status',
        '--short',
        '--untracked-files=all',
        '--',
        ...Object.keys(measuredInputs),
      ])
        .split('\n')
        .filter(Boolean),
      inputs: measuredInputs,
    },
    environment: {
      os: process.platform,
      osRelease: release(),
      arch: process.arch,
      cpu: cpus()[0]?.model,
      memoryBytes: totalmem(),
      power,
      chrome: browser.version(),
      bun: Bun.version,
      packages: versions,
      build:
        'Vite production client and SSR; React production runtime; headless Chrome, 1280x800, 1 active page, fresh HTTP cache per pair, warm browser process.',
    },
    clientAssets: fixture.clientAssets,
    summaryMs: Object.fromEntries(
      variants.map((variant) => [
        variant,
        quartiles(raw.map((trial) => quartiles(trial.samplesMs[variant]).median)),
      ]),
    ),
    raw,
  };
  const output = join(project, 'test-results', 'react-baseline.json');
  await mkdir(dirname(output), { recursive: true });
  await Bun.write(output, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`${scenario.pairs} pairs completed: ${relative(project, output)}`, report.summaryMs);
}

const mode = process.argv[2];
assert(mode === 'test' || mode === 'bench', 'Expected test or bench mode');
process.env.NODE_ENV = 'production';
const measuredInputs = mode === 'bench' ? await sourceInputs() : {};
const fixture = await startFixture();
try {
  const browser = await chromium.launch({ executablePath: await chromePath(), headless: true });
  try {
    if (mode === 'test') await verifyBrowser(browser, fixture);
    else await runBenchmark(browser, fixture, measuredInputs);
  } finally {
    await browser.close();
  }
} finally {
  await fixture.close();
}
