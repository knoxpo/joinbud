import { isBuiltin } from 'node:module';

/** The JavaScript runtime and machine that conformance evidence applies to. */
export interface CompatibilityTarget {
  /** JavaScript runtime that executes the worker. */
  readonly runtime: 'node' | 'bun';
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
  /** Package name, or the `node:` specifier of a built-in module. */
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
   * `NATIVE_COMPAT_NODE_API` or `NATIVE_COMPAT_ADDON`. */
  readonly code: string;
  /** Sentence that names the import and states the problem. */
  readonly message: string;
}

/** Scope of the executable Stage 2 fixture. Future versions or platforms require new evidence. */
export const qualifiedTarget: CompatibilityTarget = Object.freeze({
  runtime: 'node',
  version: '24.17.0',
  platform: 'darwin',
  arch: 'arm64',
  modules: '137',
  napi: '10',
});

/** Package name of the one native addon with a qualified probe. */
export const nativeAddon = '@tailwindcss/oxide-darwin-arm64';

function builtin(
  entrypoint: string,
  probe: string,
  capabilities: readonly CompatibilityCapability[] = [],
): CompatibilityQualification {
  return {
    name: entrypoint,
    version: qualifiedTarget.version,
    entrypoint,
    probe,
    license: 'MIT',
    capabilities,
    deployment: 'runtime',
  };
}

const qualifications: CompatibilityQualification[] = [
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

/** Each supported entry names an executable Stage 2 conformance probe. */
export const compatibilityQualifications: readonly CompatibilityQualification[] = Object.freeze(
  qualifications.map((record) =>
    Object.freeze({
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
  return (
    target.runtime === qualifiedTarget.runtime &&
    target.version === qualifiedTarget.version &&
    target.platform === qualifiedTarget.platform &&
    target.arch === qualifiedTarget.arch &&
    target.modules === qualifiedTarget.modules &&
    target.napi === qualifiedTarget.napi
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

/** A static import blocklist. This inspection never loads an application module. It rejects the
 * `server-only` marker, `react-dom` and `react-native-web`, `node:` specifiers the runtime lacks,
 * `.node` files and Tailwind Oxide binaries other than {@link nativeAddon}.
 * @param specifier - Import specifier as written in the source.
 * @returns The reason the import is blocked, or `undefined` when this list does not block it. */
export function importDiagnostic(specifier: string): CompatibilityDiagnostic | undefined {
  if (specifier === 'server-only' || specifier.startsWith('server-only/')) {
    return serverOnlyDiagnostic(specifier);
  }
  if (/^(react-dom|react-native-web)(?:\/|$)/.test(specifier)) {
    return {
      code: 'NATIVE_COMPAT_BROWSER_ONLY',
      message: `Browser-only import ${JSON.stringify(specifier)} cannot run in GPUI. Use a native entry or a native component.`,
    };
  }
  if (specifier.startsWith('node:') && !isBuiltin(specifier)) {
    return {
      code: 'NATIVE_COMPAT_NODE_API',
      message: `Node API ${JSON.stringify(specifier)} is unavailable in this runtime.`,
    };
  }
  if (
    /\.node(?:[?#].*)?$/.test(specifier) ||
    (specifier.startsWith('@tailwindcss/oxide-') && specifier !== nativeAddon)
  ) {
    return {
      code: 'NATIVE_COMPAT_ADDON',
      message: `Native addon ${JSON.stringify(specifier)} has no verified adapter for this target. Import a qualified package entry point.`,
    };
  }
  return undefined;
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
      entry.deployment === 'external' &&
      entry.entrypoint === specifier &&
      entry.version === version,
  );
}

function builtinSpecifier(specifier: string): string | undefined {
  if (!isBuiltin(specifier)) return undefined;
  return specifier.startsWith('node:') ? specifier : `node:${specifier}`;
}

/** Evidence found for one package or built-in module that the application reaches. */
export interface CompatibilityReportEntry {
  /** Package name, or the `node:` specifier of a built-in module. */
  readonly name: string;
  /** Installed package version. For a built-in module, the target's runtime version. */
  readonly version: string;
  /** `supported` when at least one reached entry point has a probe for this exact version on the
   * qualified target. Otherwise `analyzable`: the import resolves and has no recorded probe. */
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
}

/** Compatibility section of a native build manifest. */
export interface CompatibilityReport {
  /** Version of this report format. */
  readonly schemaVersion: 1;
  /** Version of the evidence registry that produced the report. */
  readonly registryVersion: '0.2.0';
  /** Runtime and machine the report applies to. */
  readonly target: CompatibilityTarget;
  /** Build profile passed to {@link compatibilityReport}. */
  readonly profile: CompatibilityProfile;
  /** One entry per package, in the order given. */
  readonly packages: readonly CompatibilityReportEntry[];
  /** One entry per imported built-in module, sorted by its `node:` specifier. */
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
}): CompatibilityReport {
  const {
    packages,
    imports,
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
    };
  }
  return {
    schemaVersion: 1,
    registryVersion: '0.2.0',
    target,
    profile,
    packages: packages.map((pkg) => entry(pkg, pkg.entrypoints)),
    builtins: builtins.map((name) => entry({ name, version: target.version }, [name])),
  };
}
