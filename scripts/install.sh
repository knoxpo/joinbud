#!/bin/sh
# Install the Joinbud CLI from GitHub Releases.
#
#   curl -fsSL https://github.com/knoxpo/joinbud/releases/latest/download/install.sh | sh
#
# Environment:
#   JOINBUD_VERSION   release to install, for example 0.1.0 (default: latest)
#   JOINBUD_INSTALL   install prefix (default: $HOME/.joinbud); binaries go to $JOINBUD_INSTALL/bin
#   JOINBUD_BASE_URL  download base, for testing against local artifacts
set -eu

repo="knoxpo/joinbud"
prefix="${JOINBUD_INSTALL:-$HOME/.joinbud}"

fail() { echo "joinbud install: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || fail "$1 is required"; }
need uname
need tar

case "$(uname -s)" in
  Darwin) os=apple-darwin ;;
  Linux) os=unknown-linux-gnu ;;
  *) fail "unsupported OS $(uname -s); on Windows download the .zip from https://github.com/$repo/releases" ;;
esac
case "$(uname -m)" in
  arm64 | aarch64) arch=aarch64 ;;
  x86_64 | amd64) arch=x86_64 ;;
  *) fail "unsupported CPU $(uname -m)" ;;
esac
target="$arch-$os"

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL "$1" -o "$2"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -qO "$2" "$1"; }
else
  fail "curl or wget is required"
fi

if [ -n "${JOINBUD_BASE_URL:-}" ]; then
  base="$JOINBUD_BASE_URL"
  [ -n "${JOINBUD_VERSION:-}" ] || fail "JOINBUD_VERSION is required with JOINBUD_BASE_URL"
elif [ -n "${JOINBUD_VERSION:-}" ]; then
  base="https://github.com/$repo/releases/download/v$JOINBUD_VERSION"
else
  base="https://github.com/$repo/releases/latest/download"
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT INT TERM
fetch "$base/SHA256SUMS" "$tmp/SHA256SUMS" || fail "cannot download $base/SHA256SUMS"
# A plain file name only: no directories, so the download cannot land outside $tmp.
archive="$(sed -n "s/^[0-9a-f]\{64\}  \(joinbud-[A-Za-z0-9._-]*-$target\.tar\.gz\)$/\1/p" "$tmp/SHA256SUMS" | head -n 1)"
[ -n "$archive" ] || fail "no release archive for $target"
fetch "$base/$archive" "$tmp/$archive" || fail "cannot download $archive"

expected="$(grep "  $archive\$" "$tmp/SHA256SUMS" | cut -d ' ' -f 1)"
if command -v sha256sum >/dev/null 2>&1; then
  actual="$(sha256sum "$tmp/$archive" | cut -d ' ' -f 1)"
else
  actual="$(shasum -a 256 "$tmp/$archive" | cut -d ' ' -f 1)"
fi
[ "$expected" = "$actual" ] || fail "checksum mismatch for $archive"

mkdir -p "$prefix/bin"
mkdir "$tmp/extract"
# Extract only the two binaries, and refuse links so install copies the archived files themselves.
tar -xzf "$tmp/$archive" -C "$tmp/extract" joinbud joinbud-compiler ||
  fail "$archive does not contain joinbud and joinbud-compiler"
for tool in joinbud joinbud-compiler; do
  [ -f "$tmp/extract/$tool" ] && [ ! -L "$tmp/extract/$tool" ] || fail "$archive has no regular file $tool"
  install -m 0755 "$tmp/extract/$tool" "$prefix/bin/$tool"
done

echo "Installed $("$prefix/bin/joinbud" --version) to $prefix/bin"
case ":$PATH:" in
  *":$prefix/bin:"*) ;;
  *) echo "Add it to your PATH, for example: echo 'export PATH=\"$prefix/bin:\$PATH\"' >> ~/.zshrc" ;;
esac
