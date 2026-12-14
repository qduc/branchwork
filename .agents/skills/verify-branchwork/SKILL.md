---
name: verify-branchwork
description: Launch Branchwork's browser sample against a disposable repository and drive the UI with Playwright to check history, filters, staging, committing, diff layout and word-level diff highlighting. Use after any change to index.html, ui/src, the embedded JS modules or the diff renderer.
---

# Verify Branchwork

The browser sample serves the same HTML and JS as the desktop app, so this checks the real UI.
It commits to the repository it opens, so it always runs against a throwaway demo.

## Run

```bash
cargo build --release                       # the HTML/CSS/JS are embedded at build time
D=$(mktemp -d) && cd "$D" && python3 /path/to/branchwork/demo.py atlas
# Isolate saved repositories; the server otherwise reuses the last run's list.
BRANCHWORK_WORKSPACE="$D/ws.json" /path/to/branchwork/target/release/git-workbench atlas &
node /path/to/branchwork/.agents/skills/verify-branchwork/verify.js http://127.0.0.1:8080 "$D/shots"
kill %1
```

`verify.js` exits non-zero on any failed check and writes screenshots to the directory you pass.
It checks the workspace list, history loading and filters, the Local Changes column (commit box,
select mode, hunk staging, commit), unified vs split diff rendering, word-level change highlights,
theme differences, narrow-width overflow and console cleanliness.

## Playwright resolution

`verify.js` needs the `playwright` module and is not bundled with the repo. Resolution order:

1. Plain `require('playwright')` (local install or `NODE_PATH`).
2. If the module is missing, set `NODE_PATH` to any node_modules that contains it, e.g.
   `NODE_PATH=$(npm root -g)` or another checkout's pnpm store
   (`<repo>/node_modules/.pnpm/playwright@<version>/node_modules`).
3. If the bundled Chromium is missing on the machine, the script falls back to the system Chrome
   (`channel: 'chrome'`) automatically.

## Readiness

The server prints `Open http://127.0.0.1:8080 ...` when it is listening.

## Notes

- Rebuild after every edit to a front-end file. A stale binary serves stale assets.
- A rerun against the same demo repository fails the "16 commits" check, because the script commits. Create a new demo and a new `BRANCHWORK_WORKSPACE` each run.
- Not covered: the native desktop shell (`tests/native_linux_smoke.py` needs WebKitWebDriver, Xvfb and xdotool).