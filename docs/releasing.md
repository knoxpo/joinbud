# Releasing

Every Joinbud artifact shares one version. A release produces:

| Channel                          | Artifacts                                                                                                              |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| npm                              | 15 framework packages `@joinbud/<name>`, the `@joinbud/cli` launcher and 5 platform packages `@joinbud/cli-<platform>` |
| GitHub Releases                  | `joinbud-<version>-<target>.tar.gz`/`.zip` per platform, the `.vsix`, `install.sh` and `SHA256SUMS`                    |
| VS Code Marketplace and Open VSX | `joinbud.joinbud-editor`                                                                                               |
| Zed extension registry           | `joinbud-lsp`, built by Zed from this repository                                                                       |

Supported CLI targets: `aarch64-apple-darwin`, `x86_64-apple-darwin`, `x86_64-unknown-linux-gnu`, `aarch64-unknown-linux-gnu` and `x86_64-pc-windows-msvc`.

## One-time setup

1. **npm.** Create the `joinbud` organization on npmjs.com so the `@joinbud` scope belongs to the project. Add an automation token with publish rights as the `NPM_TOKEN` secret.
2. **VS Code Marketplace.** Create the `joinbud` publisher at marketplace.visualstudio.com/manage. Under **Trusted Publishing**, add a GitHub Actions policy for owner `knoxpo`, repository `joinbud`, workflow `release.yml` and environment `release`. The workflow then publishes with `vsce publish --oidc` and needs no stored token. To publish from your own machine instead, set `VSCE_PAT` to an Azure DevOps token with the Marketplace › Manage scope, created by the same Microsoft account that owns the publisher.
3. **Open VSX.** Sign in at open-vsx.org, create the `joinbud` namespace (`npx ovsx create-namespace joinbud`) and add the token as `OVSX_PAT`.
4. **GitHub.** Create a `release` environment under Settings › Environments with required reviewers, and store `NPM_TOKEN` and `OVSX_PAT` there rather than as repository secrets.

## Build and check locally

```sh
bun scripts/release.ts check          # every manifest agrees on one version
bun scripts/release.ts all            # npm tarballs, this host's CLI, .vsix, Zed component, SHA256SUMS
bun scripts/release.ts smoke          # install the artifacts like a user and use them
bun scripts/release.ts publish        # dry run of every publish command
```

Artifacts land in `dist/release/`. `smoke` installs `@joinbud/cli` and the framework packages from the tarballs into a scratch project, runs `joinbud --version`, scaffolds an application with `joinbud create --packages`, runs `joinbud check` in it, and installs the CLI with `install.sh` against the local `SHA256SUMS`.

## Cut a release

Every change worth telling users about goes under `## Unreleased` in [CHANGELOG.md](../CHANGELOG.md) in the same pull request as the change, grouped by area, with breaking changes under **Breaking changes**. To release:

````sh
bun scripts/release.ts status          # unreleased entries, commits since the last tag, suggested version
```sh
bun scripts/release.ts version 0.2.0   # bumps every manifest and turns Unreleased into "## 0.2.0"
git commit -am "release: 0.2.0"
git tag v0.2.0
git push origin main v0.2.0
````

Pushing the tag starts `.github/workflows/release.yml`:

1. `npm`, `native` (one job per target) and `editors` build in parallel.
2. `assemble` checks that the tag matches every manifest, writes `SHA256SUMS`, runs `smoke` on Linux and dry-runs every publish command.
3. `publish` waits for approval on the `release` environment, then publishes to npm with provenance, the VS Code Marketplace and Open VSX, and creates a **draft** GitHub release with every asset, using the version's CHANGELOG.md section as its notes. Review the draft and publish it. Merging to main redeploys the docs, whose Changelog page and version badge come from the same file.

To rehearse without a tag, run the workflow from the Actions tab (`workflow_dispatch`). The `publish` input defaults to off, so the run stops after `assemble` and leaves every artifact attached to the run.

Packages publish to the `latest` npm tag, or to `next` when the version has a pre-release suffix such as `0.2.0-rc.1`.

## Zed extension registry

Zed builds extensions from source, so it does not use the artifacts above. The first time:

1. Fork `zed-industries/extensions`.
2. Add this repository as a submodule: `git submodule add https://github.com/knoxpo/joinbud.git extensions/joinbud-lsp`.
3. Add an entry to `extensions.toml`:

   ```toml
   [joinbud-lsp]
   submodule = "extensions/joinbud-lsp"
   path = "editors/zed"
   version = "0.2.0"
   ```

4. Run `pnpm sort-extensions` and open a pull request.

For later releases, update the submodule to the release tag and bump `version` in the same file. `editors/zed` carries its own `LICENSE-MIT` and `LICENSE-APACHE`, which the registry requires.

## Install script

`install.sh` is attached to every release:

```sh
curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
```

It detects the platform, downloads `SHA256SUMS` and the matching archive, verifies the checksum and installs `joinbud` and `joinbud-compiler` into `~/.joinbud/bin`. Set `JOINBUD_VERSION` to pin a release and `JOINBUD_INSTALL` to change the prefix.
