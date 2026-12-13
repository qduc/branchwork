---
name: release-branchwork
description: Cut a Branchwork release end to end - sync main, bump the version, run release gates, tag, and publish the GitHub Release with Linux/Windows/macOS installers. Use whenever the user mentions releasing, tagging, publishing, cutting or bumping a version, shipping, or building release installers for Branchwork, even if they only say "ship it", "new version", or "make a release".
---

# Release Branchwork

A release is tag-driven: pushing a `vX.Y.Z` tag triggers `.github/workflows/installers.yml`, which builds three installers and publishes a GitHub Release. Nothing is published without the tag.

Release = `v` + semver. Tag format must match `^v[0-9]+\.[0-9]+\.[0-9]+$` or CI fails immediately.

## 1. Sync and decide the version

```bash
git fetch && git status -sb        # must be clean and in sync with origin/main
git log <last-tag>..HEAD --oneline # read what shipped since the last release
git tag --sort=-creatordate | head -1
```

Pick the bump from the commit log: patch for fixes, minor for features, major for breaking changes. If local is behind, `git pull --ff-only` first - never tag a stale checkout.

If the release includes UI changes, run the `verify-branchwork` skill before tagging.

Optional local smoke (also how you install a build for daily use):

```bash
make RELEASE=1 install   # release build -> ~/Applications/Branchwork.app
```

## 2. Bump the version

Update all five files, then sync both lockfiles:

- `Cargo.toml` (git-workbench)
- `src-tauri/Cargo.toml` (branchwork)
- `src-tauri/tauri.conf.json` (`"version"`)
- `ui/package.json`
- lockfiles: run `cargo metadata --format-version 1 >/dev/null` at the repo root **and** inside `src-tauri/` (they are separate packages with separate `Cargo.lock` files; a stale lock fails `--locked` later)

```bash
git commit -am "Bump version to X.Y.Z"
```

CI rewrites `tauri.conf.json` from the tag anyway, but keep local files consistent.

## 3. Run the release gates

Mirror what CI runs on the tag; failing here is cheaper than a failed public run:

```bash
cargo +1.94.0 test --locked        # toolchain pinned by RUST_TOOLCHAIN in the Makefile
pnpm -C ui run check
pnpm -C ui test
```

## 4. Push, tag, publish

```bash
git push origin main
git tag -a vX.Y.Z -m "Branchwork X.Y.Z"
git push origin vX.Y.Z
```

The tag push starts the workflow: `Package linux-x64` (.deb), `Package windows-x64` (.exe), `Package macos-universal` (.dmg) - each runs frontend check/tests plus `cargo test --locked`, and Linux also runs the native smoke test - then `Publish GitHub Release` creates a **draft** release with generated notes + `scripts/prepare-release.sh` notes, uploads installers and SHA256SUMS, and flips it to published. The publish step is idempotent (exits early if the tag is already published).

## 5. Monitor

```bash
gh run list --workflow=installers.yml --limit=5
gh run view <run-id> --json status,conclusion,jobs
gh release view vX.Y.Z --json url,isDraft    # once publish finishes
```

Wait for the run in a background shell (poll every 30s, up to ~20 min) instead of blocking.

## Pitfalls

- **Linux smoke test is the usual blocker**: `tests/native_linux_smoke.py` has failed with "Fixture history did not load" on CI. A package failure means the release is never published. Investigate the smoke test rather than blindly re-tagging; re-running the workflow is only reasonable for suspected flake.
- **Never re-tag an existing version.** To redo: delete the tag locally and remotely (`git push origin :refs/tags/vX.Y.Z`), delete the draft release, fix, re-tag.
- **Don't tag from a dirty tree or stale main** - check `git status -sb` shows no divergence.
- **Both lockfiles matter**: root `Cargo.lock` covers git-workbench, `src-tauri/Cargo.lock` covers branchwork. Sync each in its own directory.
- Windows and macOS installers are unsigned previews; the release notes say so. That is expected, not a bug to fix.