#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob

tag=$1
installers=$2
output=$3

if [[ ! "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Expected a release tag like v0.1.0." >&2
  exit 1
fi
version=${tag#v}
mkdir -p "$output"

stage_installer() {
  local destination=$1
  shift
  if [[ $# != 1 || ! -s "$1" ]]; then
    echo "Expected exactly one installer for $destination." >&2
    return 1
  fi
  cp -- "$1" "$output/$destination"
}

stage_installer branchwork-linux-x64.deb "$installers/Branchwork-$version-linux-x64/"*.deb
stage_installer branchwork-windows-x64-preview.exe "$installers/Branchwork-$version-windows-x64/"*.exe
stage_installer branchwork-macos-universal-preview.dmg "$installers/Branchwork-$version-macos-universal/"*.dmg

(
  cd "$output"
  sha256sum branchwork-linux-x64.deb branchwork-windows-x64-preview.exe branchwork-macos-universal-preview.dmg > SHA256SUMS
)

download="https://github.com/qduc/branchwork/releases/download/$tag"
cat > "$output/release-notes.md" <<EOF
Branchwork $version is a desktop Git client for reviewing diffs, staging individual changes, and switching between repositories.

[**Linux**]($download/branchwork-linux-x64.deb) · [**Windows (preview)**]($download/branchwork-windows-x64-preview.exe) · [**macOS (preview)**]($download/branchwork-macos-universal-preview.dmg)

The Windows installer is unsigned, and the macOS app hasn’t been notarized. Your system may show a warning or block the first launch.

- **Linux** — Ubuntu 24.04 x64 (.deb)
- **Windows preview** — Windows x64 (.exe)
- **macOS preview** — Apple silicon and Intel (.dmg)

Requires [Git 2.38 or later](https://git-scm.com/downloads). [SHA-256 checksums]($download/SHA256SUMS) are available for all three installers.

Open or clone a repository, or choose **Try a sample** to practice. Use **Local changes** to review a diff and stage files, hunks, or individual lines. Use **Sync branch** to fetch, update, or push the current branch.

The build checks passed on all three platforms, including a native smoke test of the Linux package. Windows and macOS are previews while clean-machine install and launch testing continues.
EOF
