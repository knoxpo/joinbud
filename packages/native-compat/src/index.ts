import { isBuiltin } from 'node:module';

/** JavaScript runtime that executes the native worker, chosen with `"joinbud": { "runtime" }`. */
export type NativeRuntime = 'node' | 'bun';

/** Oldest version of each runtime a native worker supports. */
export const runtimeMinimums: Readonly<Record<NativeRuntime, string>> = Object.freeze({
  node: '24.0.0',
  bun: '1.4.5',
});

/** The JavaScript runtime and machine that conformance evidence applies to. */
export interface CompatibilityTarget {
  /** JavaScript runtime that executes the worker. */
  readonly runtime: NativeRuntime;
  /** Exact version of that runtime. */
  readonly version: string;
  /** Operating system, as reported by `process.platform`. */
  readonly platform: string;
  /** Processor architecture, as reported by `process.arch`. */
  readonly arch: string;
  /** Native module ABI version, as reported by `process.versions.modules`. */
  readonly modules: string;
  /** Node-API version, or an empty string when the runtime reports none. */
  readonly napi: string;
}

/** Label of the build profile a report was produced for. The report records it unchanged. */
export type CompatibilityProfile = 'compatibility' | 'hybrid';
/** System access exercised by a qualified entry point. */
export type CompatibilityCapability = 'filesystem' | 'loopback-network' | 'native-addon';

/** Evidence that one entry point of one exact dependency version passed a conformance probe. */
export interface CompatibilityQualification {
  /** Runtime the probe ran on. */
  readonly runtime: NativeRuntime;
  /** Package name, the `node:` or `bun:` specifier of a built-in module, or a runtime global
   * such as `Bun.file`. */
  readonly name: string;
  /** Exact version the probe ran against. For a built-in module, the runtime version. */
  readonly version: string;
  /** Import specifier that was tested. */
  readonly entrypoint: string;
  /** ID of the conformance probe. */
  readonly probe: string;
  /** License of the dependency. */
  readonly license: string;
  /** System access the probe exercised. */
  readonly capabilities: readonly CompatibilityCapability[];
  /** Where the code comes from: `bundle` for a package, `runtime` for a built-in module and
   * `external` for a native addon that stays in the application's dependencies. */
  readonly deployment: 'bundle' | 'runtime' | 'external';
  /** SHA-256 digest of the qualified native binary, in hexadecimal. */
  readonly sha256?: string;
}

/** A resolved dependency of the application. */
export interface CompatibilityPackage {
  /** Package name. */
  readonly name: string;
  /** Exact installed version. */
  readonly version: string;
}

/** Reason an import cannot run in the native entry. */
export interface CompatibilityDiagnostic {
  /** Stable identifier: `NATIVE_COMPAT_SERVER_ONLY`, `NATIVE_COMPAT_BROWSER_ONLY`,
   * `NATIVE_COMPAT_NODE_API`, `NATIVE_COMPAT_RUNTIME` or `NATIVE_COMPAT_ADDON`. */
  readonly code: string;
  /** Sentence that names the import and states the problem. */
  readonly message: string;
}

/** The Node target the recorded Node probes ran on. Evidence only: other targets still build. */
export const qualifiedTarget: CompatibilityTarget = Object.freeze({
  runtime: 'node',
  version: '24.17.0',
  platform: 'darwin',
  arch: 'arm64',
  modules: '137',
  napi: '10',
});

/** Every target with recorded probes: {@link qualifiedTarget} and its Bun counterpart. */
export const qualifiedTargets: readonly CompatibilityTarget[] = Object.freeze([
  qualifiedTarget,
  Object.freeze({
    runtime: 'bun',
    version: '1.4.5',
    platform: 'darwin',
    arch: 'arm64',
    modules: '147',
    napi: '10',
  } as const),
]);

/** Package name of the native addon with a recorded probe. */
export const nativeAddon = '@tailwindcss/oxide-darwin-arm64';

function builtin(
  entrypoint: string,
  probe: string,
  capabilities: readonly CompatibilityCapability[] = [],
  runtime: NativeRuntime = 'node',
): CompatibilityQualification {
  return {
    runtime,
    name: entrypoint,
    version: qualifiedTargets.find((target) => target.runtime === runtime)?.version ?? '',
    entrypoint,
    probe,
    license: 'MIT',
    capabilities,
    deployment: 'runtime',
  };
}

const qualifications: (Omit<CompatibilityQualification, 'runtime'> & {
  runtime?: NativeRuntime;
})[] = [
  {
    name: 'lodash-es',
    version: '4.18.1',
    entrypoint: 'lodash-es',
    probe: 'utility',
    license: 'MIT',
    capabilities: [],
    deployment: 'bundle',
  },
  {
    name: 'zod',
    version: '4.6.7',
    entrypoint: 'zod',
    probe: 'validation',
    license: 'MIT',
    capabilities: [],
    deployment: 'bundle',
  },
  {
    name: 'decimal.js',
    version: '10.6.0',
    entrypoint: 'decimal.js',
    probe: 'decimal',
    license: 'MIT',
    capabilities: [],
    deployment: 'bundle',
  },
  builtin('node:fs/promises', 'filesystem', ['filesystem']),
  builtin('node:buffer', 'buffer'),
  builtin('node:crypto', 'digest'),
  builtin('node:http', 'http', ['loopback-network']),
  builtin('node:sqlite', 'sqlite'),
  builtin('bun:sqlite', 'bun-sqlite', [], 'bun'),
  builtin('Bun.file', 'bun-file', ['filesystem'], 'bun'),
  builtin('Bun.serve', 'bun-serve', ['loopback-network'], 'bun'),
  {
    name: nativeAddon,
    version: '4.3.5',
    entrypoint: nativeAddon,
    probe: 'native-addon',
    license: 'MIT',
    capabilities: ['native-addon'],
    deployment: 'external',
    sha256: 'dc05e9a976b7a2827783baf6fcf3e3309740e68c45286d3acba0a80c18e2261e',
  },
];

/** Each entry names an executable conformance probe in `tests/fixtures/native/compat`. The
 * registry is evidence for the report; it does not decide what may be imported. */
export const compatibilityQualifications: readonly CompatibilityQualification[] = Object.freeze(
  qualifications.map((record) =>
    Object.freeze({
      runtime: 'node' as const,
      ...record,
      capabilities: Object.freeze(record.capabilities),
    }),
  ),
);

/** Describe the runtime and machine of the current process.
 * @returns The target read from `process`. */
export function currentCompatibilityTarget(): CompatibilityTarget {
  return {
    runtime: process.versions.bun ? 'bun' : 'node',
    version: process.versions.bun ?? process.versions.node,
    platform: process.platform,
    arch: process.arch,
    modules: process.versions.modules,
    napi: process.versions.napi ?? '',
  };
}

function isQualifiedTarget(target: CompatibilityTarget): boolean {
  return qualifiedTargets.some(
    (qualified) =>
      target.runtime === qualified.runtime &&
      target.version === qualified.version &&
      target.platform === qualified.platform &&
      target.arch === qualified.arch &&
      target.modules === qualified.modules &&
      target.napi === qualified.napi,
  );
}

/** An explicit project naming convention for components that run on a server.
 * @param path - File path to test.
 * @returns Whether the file name contains `.server.` before its extension. */
export function isServerOnlyFile(path: string): boolean {
  return /\.server\.[^/\\]+$/.test(path);
}

/** Build the diagnostic for an import that may only run on a server.
 * @param specifier - Import specifier or file path to name in the message.
 * @returns A `NATIVE_COMPAT_SERVER_ONLY` diagnostic. */
export function serverOnlyDiagnostic(specifier: string): CompatibilityDiagnostic {
  return {
    code: 'NATIVE_COMPAT_SERVER_ONLY',
    message: `Server-only import ${JSON.stringify(specifier)} cannot run in the native entry.`,
  };
}

/** An import pattern the native entry refuses, with the reason. */
export interface RejectedImport {
  /** Matches the import specifier as written. */
  readonly pattern: RegExp;
  /** Diagnostic code reported for a match. */
  readonly code: string;
  /** Why the import cannot run, ending with what to do instead. */
  readonly reason: string;
}

/** Packages refused by name. `react-dom` is not here: the native renderer provides it. */
export const rejectedImports: readonly RejectedImport[] = Object.freeze([
  {
    pattern: /^server-only(?:\/|$)/,
    code: 'NATIVE_COMPAT_SERVER_ONLY',
    reason: 'cannot run in the native entry.',
  },
  {
    pattern: /^react-native-web(?:\/|$)/,
    code: 'NATIVE_COMPAT_BROWSER_ONLY',
    reason: 'renders to a browser DOM and cannot run in GPUI. Use a native component.',
  },
]);

/** Native addon packages known not to work in a native worker, with the reason. Each other
 * addon builds with a warning. */
export const knownBadAddons: Readonly<Record<string, string>> = Object.freeze({});

/** A static import check. It never loads an application module. It rejects
 * {@link rejectedImports}, `node:` specifiers the runtime lacks, `bun:` specifiers on Node and
 * direct `.node` file imports. Packages that ship native addons are checked by
 * {@link addonDiagnostic} once resolved.
 * @param specifier - Import specifier as written in the source.
 * @param runtime - Runtime the worker runs on. Defaults to `node`.
 * @returns The reason the import is blocked, or `undefined` when it may run. */
export function importDiagnostic(
  specifier: string,
  runtime: NativeRuntime = 'node',
): CompatibilityDiagnostic | undefined {
  const rejected = rejectedImports.find(({ pattern }) => pattern.test(specifier));
  if (rejected?.code === 'NATIVE_COMPAT_SERVER_ONLY') return serverOnlyDiagnostic(specifier);
  if (rejected) {
    return {
      code: rejected.code,
      message: `Import ${JSON.stringify(specifier)} ${rejected.reason}`,
    };
  }
  if (specifier === 'bun' || specifier.startsWith('bun:')) {
    return runtime === 'bun'
      ? undefined
      : {
          code: 'NATIVE_COMPAT_RUNTIME',
          message: `${JSON.stringify(specifier)} needs the Bun runtime. Set "joinbud": { "runtime": "bun" } in package.json.`,
        };
  }
  if (specifier.startsWith('node:') && !isBuiltin(specifier)) {
    return {
      code: 'NATIVE_COMPAT_NODE_API',
      message: `Node API ${JSON.stringify(specifier)} is unavailable in this runtime.`,
    };
  }
  if (/\.node(?:[?#].*)?$/.test(specifier)) {
    return {
      code: 'NATIVE_COMPAT_ADDON',
      message: `Native addon file ${JSON.stringify(specifier)} cannot be bundled. Import the package that loads it.`,
    };
  }
  return undefined;
}

/** A package that ships a native addon, as read from its `package.json`. */
export interface AddonPackage extends CompatibilityPackage {
  /** The package's `os` field. */
  readonly os?: readonly string[];
  /** The package's `cpu` field. */
  readonly cpu?: readonly string[];
}

function excludes(list: readonly string[] | undefined, value: string): boolean {
  if (!list?.length) return false;
  if (list.includes(`!${value}`)) return true;
  const allowed = list.filter((item) => !item.startsWith('!'));
  return allowed.length > 0 && !allowed.includes(value);
}

/** Check a package that ships a native addon against a target. The addon stays outside the
 * bundle and is loaded from the application's `node_modules` at run time.
 * @param pkg - The package, with its `os` and `cpu` fields.
 * @param target - Runtime and machine to check. Defaults to the current process.
 * @returns An error when the package is in {@link knownBadAddons} or excludes the target's
 * platform or architecture; otherwise `undefined`. */
export function addonDiagnostic(
  pkg: AddonPackage,
  target: CompatibilityTarget = currentCompatibilityTarget(),
): CompatibilityDiagnostic | undefined {
  const known = knownBadAddons[pkg.name];
  if (known) {
    return {
      code: 'NATIVE_COMPAT_ADDON',
      message: `Native addon ${JSON.stringify(pkg.name)} does not work in a native worker: ${known}`,
    };
  }
  if (excludes(pkg.os, target.platform) || excludes(pkg.cpu, target.arch)) {
    return {
      code: 'NATIVE_COMPAT_ADDON',
      message: `Native addon ${JSON.stringify(pkg.name)} is built for ${pkg.os?.join(', ') ?? 'any OS'}/${pkg.cpu?.join(', ') ?? 'any CPU'}, not ${target.platform}/${target.arch}.`,
    };
  }
  return undefined;
}

/** The warning a build prints for an allowed native addon.
 * @param pkg - The addon package.
 * @param target - Runtime and machine of the build. Defaults to the current process.
 * @returns One sentence naming the package and what its binary is tied to. */
export function addonWarning(
  pkg: CompatibilityPackage,
  target: CompatibilityTarget = currentCompatibilityTarget(),
): string {
  return `${pkg.name}@${pkg.version} contains a native addon. It loads from node_modules at run time and only works on ${target.platform}/${target.arch} with a runtime of ABI ${target.modules} (${target.runtime} ${target.version}); rebuild it for each platform you ship.`;
}

/** Look up the evidence for a native addon on a target.
 * @param specifier - Import specifier of the addon package.
 * @param version - Installed version of that package.
 * @param target - Runtime and machine to check. Defaults to the current process.
 * @returns The matching record, or `undefined` when the target differs from
 * {@link qualifiedTarget} or no record matches the specifier and exact version. */
export function qualifyNativeAddon(
  specifier: string,
  version: string | undefined,
  target: CompatibilityTarget = currentCompatibilityTarget(),
): CompatibilityQualification | undefined {
  if (!isQualifiedTarget(target)) return undefined;
  return compatibilityQualifications.find(
    (entry) =>
      entry.runtime === target.runtime &&
      entry.deployment === 'external' &&
      entry.entrypoint === specifier &&
      entry.version === version,
  );
}

function builtinSpecifier(specifier: string): string | undefined {
  if (specifier === 'bun' || specifier.startsWith('bun:')) return specifier;
  if (!isBuiltin(specifier)) return undefined;
  return specifier.startsWith('node:') ? specifier : `node:${specifier}`;
}

/** Evidence found for one package or built-in module that the application reaches. */
export interface CompatibilityReportEntry {
  /** Package name, or the `node:` specifier of a built-in module. */
  readonly name: string;
  /** Installed package version. For a built-in module, the target's runtime version. */
  readonly version: string;
  /** `supported` when at least one reached entry point has a probe for this exact version on a
   * qualified target. Otherwise `analyzable`: the import resolves, is allowed, and has no
   * recorded probe. */
  readonly status: 'supported' | 'analyzable';
  /** Reached entry points that have a probe. */
  readonly testedEntrypoints: readonly string[];
  /** IDs of the probes for those entry points. */
  readonly probes: readonly string[];
  /** System access exercised by those probes, without duplicates. */
  readonly capabilities: readonly CompatibilityCapability[];
  /** Licenses recorded for those entry points, without duplicates. */
  readonly licenses: readonly string[];
  /** Native binaries to verify by SHA-256 digest. */
  readonly externalArtifacts: readonly { entrypoint: string; sha256: string }[];
  /** Present when the package ships a native addon that stays outside the bundle. */
  readonly nativeAddon?: true;
}

/** Compatibility section of a native build manifest. */
export interface CompatibilityReport {
  /** Version of this report format. */
  readonly schemaVersion: 1;
  /** Version of the evidence registry that produced the report. */
  readonly registryVersion: '0.3.0';
  /** Runtime and machine the report applies to. */
  readonly target: CompatibilityTarget;
  /** Build profile passed to {@link compatibilityReport}. */
  readonly profile: CompatibilityProfile;
  /** One entry per package, in the order given. */
  readonly packages: readonly CompatibilityReportEntry[];
  /** One entry per imported built-in module, sorted by its `node:` or `bun:` specifier. */
  readonly builtins: readonly CompatibilityReportEntry[];
}

/** Correlate the actual resolved imports with exact evidence. Other imports stay analyzable.
 * @param options - Reached packages, import specifiers, and the target and profile to report.
 * @returns A report with one entry per package and per imported built-in module. */
export function compatibilityReport(options: {
  /** Reached packages with the entry points the application imports from each. */
  packages: readonly (CompatibilityPackage & { readonly entrypoints: readonly string[] })[];
  /** Every import specifier the application reaches. Only built-in modules are read from it. */
  imports: readonly string[];
  /** Runtime and machine to report. Defaults to the current process. */
  target?: CompatibilityTarget;
  /** Build profile to record. Defaults to `compatibility`. */
  profile?: CompatibilityProfile;
  /** Names of reached packages that ship a native addon. */
  addons?: readonly string[];
}): CompatibilityReport {
  const {
    packages,
    imports,
    addons = [],
    target = currentCompatibilityTarget(),
    profile = 'compatibility',
  } = options;
  const qualified = isQualifiedTarget(target);
  const builtins = [
    ...new Set(imports.flatMap((specifier) => builtinSpecifier(specifier) ?? [])),
  ].sort();
  function entry(
    pkg: CompatibilityPackage,
    entrypoints: readonly string[],
  ): CompatibilityReportEntry {
    const used = new Set(entrypoints);
    const tested = qualified
      ? compatibilityQualifications.filter(
          (record) =>
            record.runtime === target.runtime &&
            record.name === pkg.name &&
            record.version === pkg.version &&
            used.has(record.entrypoint),
        )
      : [];
    return {
      name: pkg.name,
      version: pkg.version,
      status: tested.length ? 'supported' : 'analyzable',
      testedEntrypoints: tested.map((record) => record.entrypoint),
      probes: tested.map((record) => record.probe),
      capabilities: [...new Set(tested.flatMap((record) => record.capabilities))],
      licenses: [...new Set(tested.map((record) => record.license))],
      externalArtifacts: tested.flatMap(({ entrypoint, sha256 }) =>
        sha256 ? [{ entrypoint, sha256 }] : [],
      ),
      ...(addons.includes(pkg.name) && { nativeAddon: true as const }),
    };
  }
  return {
    schemaVersion: 1,
    registryVersion: '0.3.0',
    target,
    profile,
    packages: packages.map((pkg) => entry(pkg, pkg.entrypoints)),
    builtins: builtins.map((name) => entry({ name, version: target.version }, [name])),
  };
}
