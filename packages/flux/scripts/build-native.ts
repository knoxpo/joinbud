import {
  copyFileSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { $ } from 'bun';

if (process.platform !== 'darwin' || process.arch !== 'arm64') {
  throw new Error('The Flux addon build supports macOS arm64');
}

const root = resolve(import.meta.dir, '../../..');
const target = 'aarch64-apple-darwin';
// openssl-sys also accepts target-prefixed overrides that can change the selected library.
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !/(^|_)OPENSSL_/.test(name)),
);
environment.OPENSSL_NO_VENDOR = '0';
environment.OPENSSL_STATIC = '1';
const metadata: {
  target_directory: string;
  packages: { name: string; version: string; manifest_path: string }[];
} =
  await $`cargo metadata --locked --features joinbud-flux-napi/openssl --filter-platform ${target} --format-version 1`
    .cwd(root)
    .env(environment)
    .json();

const notices = ['openssl-src', 'rustls-openssl', 'openssl', 'openssl-sys'].flatMap((name) => {
  const crate = metadata.packages.find((pkg) => pkg.name === name);
  if (!crate) throw new Error(`The Flux package build requires the locked ${name} crate`);
  const base = dirname(crate.manifest_path);
  const source = name === 'openssl-src' ? join(base, 'openssl') : base;
  const files = readdirSync(source).filter((file) => /^(LICENSE|NOTICE)(?:$|[-.])/.test(file));
  if (!files.some((file) => file.startsWith('LICENSE'))) {
    throw new Error(`No license was found in ${name} ${crate.version}`);
  }
  return files
    .sort()
    .map(
      (file) => `${name} ${crate.version} — ${file}\n${readFileSync(join(source, file), 'utf8')}`,
    );
});

await $`cargo rustc --locked --release --target ${target} -p joinbud-flux-napi --features openssl -- -C split-debuginfo=off -C strip=none -C link-arg=-Wl,-no_fixup_chains -C link-arg=-Wl,-install_name,@rpath/joinbud-flux.node`
  .cwd(root)
  .env(environment);

const directory = resolve(import.meta.dir, '../dist/native');
const addon = join(directory, 'joinbud-flux.node');
const staging = `${addon}.${process.pid}.tmp`;
const noticeFile = join(directory, 'THIRD-PARTY-NOTICES.txt');
const stagedNotices = `${noticeFile}.${process.pid}.tmp`;
mkdirSync(directory, { recursive: true });
try {
  copyFileSync(
    join(metadata.target_directory, target, 'release/libjoinbud_flux_napi.dylib'),
    staging,
  );
  const arch = (await $`/usr/bin/lipo -archs ${staging}`.text()).trim();
  if (arch !== 'arm64') throw new Error(`Unexpected Flux addon architecture: ${arch}`);

  const layout = await $`/usr/bin/otool -l ${staging}`.text();
  if (!layout.includes('LC_DYLD_INFO_ONLY') || layout.includes('LC_DYLD_CHAINED_FIXUPS')) {
    throw new Error('The Flux addon has an incompatible Mach-O fixup layout');
  }
  const linked = await $`/usr/bin/otool -L ${staging}`.text();
  const dependencies = linked
    .trim()
    .split('\n')
    .slice(2)
    .map((line) => line.trim().split(' (compatibility version ')[0]);
  for (const dependency of dependencies) {
    const system =
      dependency.startsWith('/usr/lib/') || dependency.startsWith('/System/Library/Frameworks/');
    if (!system || /\/lib(ssl|crypto)(?:\.|$)/.test(dependency)) {
      throw new Error(`The Flux addon has a nonportable dependency: ${dependency}`);
    }
  }

  const exports = (await $`/usr/bin/nm -gU ${staging}`.text())
    .trim()
    .split('\n')
    .map((line) => line.trim().split(/\s+/).at(-1));
  if (exports.length !== 1 || exports[0] !== '_napi_register_module_v1') {
    throw new Error('The Flux addon must export only the Node-API registration entry point');
  }
  const imports = await $`/usr/bin/nm -u ${staging}`.text();
  if (
    /^\s*_(?:ASN1|BIO|BN|CRYPTO|d2i|ERR|EVP|i2d|OBJ|OPENSSL|OSSL|PEM|RAND|SSL|TLS|X509)_/m.test(
      imports,
    )
  ) {
    throw new Error('The Flux addon imports unresolved OpenSSL symbols');
  }
  await $`/usr/bin/codesign --verify --strict ${staging}`;

  writeFileSync(stagedNotices, `${notices.join('\n\n')}\n`);
  renameSync(stagedNotices, noticeFile);
  renameSync(staging, addon);
} finally {
  rmSync(staging, { force: true });
  rmSync(stagedNotices, { force: true });
}
