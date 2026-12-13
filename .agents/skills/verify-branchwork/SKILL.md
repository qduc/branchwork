---
name: verify-branchwork
description: Launch Branchwork's browser sample against a disposable repository and drive the UI with Playwright to check history, filters, staging, committing and diff layout. Use after any change to index.html, workspace.html, ui.css, desktop.css or the JS modules.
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
node .claude/skills/verify-branchwork/verify.js http://127.0.0.1:8080 "$D/shots"
kill %1
```

`verify.js` needs Playwright (`NODE_PATH=$(npm root -g)` if it is installed globally) and exits non-zero on any failed check.
It prints PASS/FAIL per check and writes screenshots to the directory you pass.

## Readiness

The server prints `Open http://127.0.0.1:8080 ...` when it is listening.

## Notes

- Rebuild after every edit to a front-end file. A stale binary serves stale assets.
- A rerun against the same demo repository fails the "16 commits" check, because the script commits. Create a new demo and a new `BRANCHWORK_WORKSPACE` each run.
- Not covered: the native desktop shell (`tests/native_linux_smoke.py` needs WebKitWebDriver, Xvfb and xdotool).
