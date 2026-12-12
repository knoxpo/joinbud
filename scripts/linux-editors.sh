#!/usr/bin/env bash
# Only for the disposable Ubuntu runner. Keep the two profiles and binaries out of the build graph.
set -euo pipefail
[[ "$GITHUB_ACTIONS" == true && "$(uname -sm)" == 'Linux x86_64' ]]
tools="$PWD/.tools/editors"
profile="$tools/zed-profile"
mkdir -p "$profile"/{config,languages/vtsls,extensions/installed/{biome,joinbud-lsp}} "$tools/vscode-extensions"
fetch() {
  curl --fail --location --retry 3 --max-time 180 --silent --show-error "$1" -o "$tools/$2"
  echo "$3  $tools/$2" | sha256sum --check
}
fetch https://update.code.visualstudio.com/1.150.0/linux-x64/stable code.tgz eec9b2fef7f202ea964c29f4ad27a0925f5980e4b9932207a6555cd875661105
fetch https://open-vsx.org/api/biomejs/biome/3.8.1/file/biomejs.biome-3.8.1.vsix biome.vsix 710eca3be8579611ddf25fe3d6fca956cbf6eb318a9007672d03c3bf4d607d28
fetch https://github.com/zed-industries/zed/releases/download/v1.32.0/zed-linux-x86_64.tar.gz zed.tgz ce164b3f1f92cc947379c6c1dad359d0d7ac05fe1439a5ef387f4ddbc2a8221c
fetch https://api.zed.dev/extensions/biome/0.3.2/download biome.tgz 25d98acfe6d29fb61bd4d2d008a0e8d85bb9ab449c916f76ec3ded282f88c0e3
tar xzf "$tools/code.tgz" -C "$tools"
tar xzf "$tools/zed.tgz" -C "$tools"
tar xzf "$tools/biome.tgz" -C "$profile/extensions/installed/biome"
unzip -q "$tools/biome.vsix" 'extension/*' -d "$tools"
mv "$tools/extension" "$tools/vscode-extensions/biomejs.biome-3.8.1"
rustup target add wasm32-wasip2
bun run build:editor-adapters
cp test-results/distributions/zed/build-*/extension.{toml,wasm} "$profile/extensions/installed/joinbud-lsp/"
npm install --prefix "$profile/languages/vtsls" --ignore-scripts --no-audit --no-fund --save-exact @vtsls/language-server@0.3.0
mkdir -p test-results/zed-workspace "$tools/zed-config"
ln -s "$profile/config" "$tools/zed-config/zed"
echo '{"auto_update":false,"disable_ai":true,"telemetry":{"metrics":false,"diagnostics":false},"languages":{"TypeScript":{}},"lsp":{"biome":{"binary":{"path":"'"$PWD"'/node_modules/.bin/biome"}}}}' > "$profile/config/settings.json"
echo '{"name":"joinbud-editor-fixture","private":true,"dependencies":{"@joinbud/router":"*"}}' > test-results/zed-workspace/package.json
echo '{"compilerOptions":{"strict":true,"noEmit":true}}' > test-results/zed-workspace/tsconfig.json
echo '{"root":true,"linter":{"enabled":true},"formatter":{"enabled":true}}' > test-results/zed-workspace/biome.json
{
  echo "VSCODE_CLI=$tools/VSCode-linux-x64/bin/code"
  echo "ZED_BINARY=$tools/zed.app/libexec/zed-editor"
  echo "ZED_TEST_CLI=$tools/zed.app/bin/zed"
  echo "ZED_TEST_NODE=$(command -v node)"
  echo "ZED_ALLOW_EMULATED_GPU=1"
  echo "LIBGL_ALWAYS_SOFTWARE=1"
} >> "$GITHUB_ENV"
ls "$tools/zed.app/libexec"
