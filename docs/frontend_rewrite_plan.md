# Branchwork Frontend Rewrite Plan (Svelte 5 + TypeScript + Bits UI + Tailwind v4)

## Goal Description

Replace Branchwork’s ~12,000 lines of unstructured vanilla HTML/JS/CSS (`index.html`, `workspace.html`, 15 global-scope `.js` files, and fragmented CSS) with a clean, typed, component-driven **Single-Page Application (SPA)** in `ui/` built on **Svelte 5 (Runes) + TypeScript + Vite + Tailwind CSS v4 + Bits UI + Paneforge + Lucide Svelte**.

This rewrite preserves **100% of the Rust Git backend (`src/*.rs`) and Tauri native commands (`src-tauri/src/main.rs`)**, supports **both Tauri desktop and standalone `cargo run` browser mode** from a single compiled `ui/dist/` bundle, eliminates full-page reloads when switching repositories, fixes every runtime/UI bug uncovered in the audit, and enforces a strict, pixel-aligned desktop IDE design system.

---

## User Review Required

> [!IMPORTANT]
> **Build Toolchain Addition (`Node.js` + `pnpm` at build time only):** Building Branchwork from source (and CI workflows in [desktop.yml](file:///home/antigravity/qduc/branchwork/.github/workflows/desktop.yml) / [installers.yml](file:///home/antigravity/qduc/branchwork/.github/workflows/installers.yml)) will run `pnpm -C ui install --frozen-lockfile && pnpm -C ui run build` to compile `ui/dist/` before Cargo embeds the assets. End-user desktop binaries (`.deb`, `.exe`, `.dmg`) and the `cargo run` binary remain self-contained native executables with zero Node runtime dependency.

Key structural upgrades included in this cutover:
1. **Unified SPA Navigation:** Switching between Workspace Overview and any Repository Checkout (`⌘K` / `Ctrl+K`, sidebar links, or native `File → Open Recent`) updates reactive Svelte 5 state in-memory with zero page flash. In browser mode (`cargo run`), `/r/<id>/` URLs continue to work via `history.pushState` so separate browser tabs stay isolated on their own checkouts.
2. **Strict Locked Design System:** Replaces all ad-hoc padding (`0/10/12/16/20px`), mixed chevrons (4 styles), raw native `<select>` dropdowns, and 10 competing modal layouts with a single locked primitive kit (`ui/src/lib/components/ui/`) on a 4px grid where every pane header locks to `40px` (`h-10`) for continuous horizontal hairline seams.
3. **Clean Removal of Legacy Root Assets:** Once `ui/dist/` is wired into Cargo and Tauri, the 19 legacy root frontend files (`index.html`, `workspace.html`, `*.js`, `*.css`) are deleted so there is one source of truth.

---

## Architecture & Design System

```mermaid
flowchart LR
    subgraph UI["ui/ (Svelte 5 + TypeScript + Vite + Tailwind v4)"]
        Primitives["ui/src/lib/components/ui/<br/>Bits UI + Paneforge + Lucide"]
        Stores["ui/src/lib/stores/<br/>Runes ($state / $derived)<br/>Workspace · Checkout · Toast · Prefs"]
        API["ui/src/lib/api/<br/>Typed Client + AbortSignal<br/>HTTP fetch & Tauri invoke"]
        GitLib["ui/src/lib/git/<br/>Pure TS: Graph · Patch Pager<br/>Conflict Blocks · File Tree"]
        Views["ui/src/lib/views/<br/>WorkspaceView · CheckoutShell<br/>HistoryView · LocalChangesView"]
        Modals["ui/src/lib/modals/<br/>22 Typed Workflow Modals"]
    end

    subgraph Dist["ui/dist/ (Static Bundle)"]
        Bundle["index.html + assets/*"]
    end

    subgraph Rust["Existing Rust & Tauri Backend"]
        RootBuild["build.rs (OUT_DIR asset table)"]
        LibRs["src/lib.rs (HTTP Server + CSP)"]
        Tauri["src-tauri/ (frontendDist: ../ui/dist)"]
    end

    Primitives --> Views
    Primitives --> Modals
    Stores --> Views
    Stores --> Modals
    GitLib --> Views
    GitLib --> Modals
    API --> Stores
    UI -->|"vite build"| Bundle
    Bundle --> RootBuild --> LibRs
    Bundle --> Tauri
```

### Visual Consistency & Alignment Rules (Fixing the "Thousand Paper Cuts")

| Surface / Element | Locked Specification | Fixes |
| :--- | :--- | :--- |
| **Window Top Bar** | `h-11` (`44px`), `px-3` (`12px`), `border-b border-line`, `flex items-center gap-2` (no unpredictable desktop height wrap) | Eliminates jagged top bar wrapping and cramped `#repo-switch-button` `⌘K` overflow |
| **Activity Rail** | `w-11` (`44px`), `py-2`, `bg-side border-r border-line`, `32×32px` (`size-8`) triggers + left `2.5px` active bar + Bits UI Tooltip | Uniform rail buttons and crisp numeric badge pill on Local Changes |
| **Pane Headers (`<PaneHeader>`)** | Mandatory **`h-10` (`40px`)** fixed height, `px-3` (`12px`), `border-b border-line` across Sidebar, Log table header, Inspector, Changed Files, and Diff header | Guarantees unbroken horizontal hairline seam across all split panes; filter bars mount *below* `<PaneHeader>` rather than inflating it |
| **Column Padding Axis** | Uniform **`px-3` (`12px`)** horizontal padding across every sidebar section, search bar, file row, pager, and commit composer | Eliminates the 4 competing left-alignment axes (`10/12/16/20px`) inside `#changesStack` and `#navigation` |
| **Icons & Disclosures** | 100% `@lucide/svelte` (`size-4` controls, `size-3.5` inline/chevrons, `strokeWidth={1.75}`); single `ChevronRight` rotation (`data-[state=open]:rotate-90`) | Eliminates 4 mixed chevron styles, custom `20×20` Tag SVG, Unicode `'▸'/'⋯'`, and `textContent` overwrites that wiped button icons |
| **Controls & Dropdowns** | `<Button>`, `<IconButton>`, `<Select>` (Bits UI custom popover), `<SegmentedControl>` (Bits UI ToggleGroup) locked to `h-7` (`28px`) toolbar / `h-8` (`32px`) modal | Eliminates native OS `<select>` visual clash and workspace vs. checkout `<button>` mismatch |
| **Modals (`<Modal>`)** | Bits UI Dialog with 4 locked width tiers (`sm: 420px`, `md: 560px`, `lg: 720px`, `xl: 1040px`) + `fullscreen` sheet, uniform `p-5` header/body/footer | Replaces 10 ad-hoc `.branch-form` width/padding/border-radius overrides |
| **Stacking (`z-index` tokens)** | Top Layer / explicit scale (`--z-sticky: 10`, `--z-drawer: 20`, `--z-overlay: 40`, `--z-modal: 50`, `--z-menu: 60`, `--z-toast: 100`) | Ensures toasts always render above fullscreen diff/compare overlays |

---

## Proposed Changes

### 1. Frontend Workspace & Build Pipeline (`ui/`)

Create a dedicated `ui/` directory using Vite 8, Svelte 5, TypeScript, Tailwind CSS v4 (`@tailwindcss/vite`), Bits UI, Paneforge, Lucide Svelte, and Vitest.

#### [NEW] ui/package.json
```json
{
  "name": "branchwork-ui",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "vite build",
    "check": "svelte-check --tsconfig ./tsconfig.json",
    "test": "vitest run"
  },
  "dependencies": {
    "@internationalized/date": "^3.8.1",
    "@lucide/svelte": "^1.90.0",
    "bits-ui": "^2.24.0",
    "paneforge": "^1.0.2"
  },
  "devDependencies": {
    "@sveltejs/vite-plugin-svelte": "^7.3.3",
    "@tailwindcss/vite": "^4.3.5",
    "@testing-library/svelte": "^5.2.8",
    "@types/node": "^22.15.0",
    "jsdom": "^26.1.0",
    "svelte": "^5.60.2",
    "svelte-check": "^4.7.9",
    "tailwindcss": "^4.3.5",
    "typescript": "^5.8.3",
    "vite": "^8.4.2",
    "vitest": "^5.1.2"
  }
}
```

#### [NEW] ui/vite.config.ts
Configures `@tailwindcss/vite` and `@sveltejs/vite-plugin-svelte`, outputs to `ui/dist`, proxies `/api` and `/r` to `http://127.0.0.1:8080` during `vite dev`, and configures Vitest (`jsdom` environment).

#### [NEW] ui/tsconfig.json & ui/index.html
Strict TypeScript config (`"strict": true`, `"moduleResolution": "bundler"`) and a clean, CSP-compliant `ui/index.html` containing zero inline scripts or styles (`<div id="app"></div>` + `<script type="module" src="/src/main.ts"></script>`).

#### [NEW] ui/src/app.css
Tailwind CSS v4 `@theme` design tokens mapping Branchwork’s dark and `@media (prefers-color-scheme: light)` palettes (`--color-bg`, `--color-side`, `--color-panel`, `--color-raised`, `--color-line`, `--color-line-strong`, `--color-text`, `--color-muted`, `--color-dim`, `--color-accent`, `--color-primary`, `--color-selection`, `--color-green`, `--color-amber`, `--color-red`, `--color-add-bg`, `--color-add-ink`, `--color-del-bg`, `--color-del-ink`, `--color-hunk-bg`, `--color-lane-1..6`), tabular numerals, custom thin scrollbars, and `prefers-reduced-motion`.

---

### 2. Rust & Tauri Asset Integration (Single Source of Truth)

Eliminate the triplicated 20-file manual lists in `src/lib.rs` and `src-tauri/build.rs`. Both runtimes consume `ui/dist/` directly.

#### [NEW] build.rs
Root Cargo build script for `git-workbench` that walks `ui/dist/` (running `pnpm -C ui run build` automatically if `ui/dist/index.html` is not yet built during local `cargo test`/`cargo build`) and emits `$OUT_DIR/frontend_assets.rs`:
```rust
// Generated in $OUT_DIR/frontend_assets.rs:
pub fn get_asset(path: &str) -> Option<(&'static str, &'static [u8])> { ... }
```

#### [MODIFY] [src/lib.rs](file:///home/antigravity/qduc/branchwork/src/lib.rs)
- Include `$OUT_DIR/frontend_assets.rs` and replace the hardcoded 19-arm `include_str!` table in [`route()`](file:///home/antigravity/qduc/branchwork/src/lib.rs#L833-L869):
  - `GET /`, `GET /index.html`, `GET /workspace.html`, and `GET /r/<id>/` return `index.html` from `get_asset("/index.html")`.
  - Any `GET` matching `get_asset(&request.path)` (e.g. `/assets/...`) returns the compiled bytes and MIME type, with `Cache-Control: public, max-age=31536000, immutable` on hashed `/assets/*` bundles and `Cache-Control: no-store` on HTML and `/api/*`.
- Add strict `Content-Security-Policy` header in [`handle()`](file:///home/antigravity/qduc/branchwork/src/lib.rs#L888-L899) matching Tauri (`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'`).

#### [MODIFY] [src-tauri/build.rs](file:///home/antigravity/qduc/branchwork/src-tauri/build.rs)
Remove the manual 20-file `fs::copy` loop; watch `../ui/dist` (building `ui` if absent) and run `tauri_build::build()`.

#### [MODIFY] [src-tauri/tauri.conf.json](file:///home/antigravity/qduc/branchwork/src-tauri/tauri.conf.json) & [src-tauri/src/main.rs](file:///home/antigravity/qduc/branchwork/src-tauri/src/main.rs)
- Update `build.frontendDist` to `"../ui/dist"`, `build.beforeBuildCommand` to `"pnpm -C ../ui run build"`, and `app.windows[0].url` to `"index.html"`.
- Update `csp` in `tauri.conf.json` to allow `style-src 'self' 'unsafe-inline'` for Bits UI / Paneforge dynamic positioning variables while keeping `script-src 'self'` locked down.

---

### 3. Typed Transport, API Layer & Pure Git Domain Logic (`ui/src/lib/`)

#### [NEW] ui/src/lib/types/git.ts
Complete TypeScript interfaces for every backend payload:
- `WorkspaceEntry`, `WorkspaceResponse`, `TransferProgress`, `DirectorySelection`
- `RepoStatus`, `ActionSnapshot`, `BranchInfo`, `OperationRecovery`, `CommitRow`, `HistoryPageResponse`
- `ChangedFile`, `PagedFilesResponse`, `FolderCount`, `PatchPageResponse`
- `TagItem`, `TagsPageResponse`, `StashEntry`, `StashReview`, `WorktreeEntry`
- `NetworkBranchState`, `RemoteSettings`, `StaleTrackingSnapshot`
- `ConflictDetails`, `ConflictBlock`, `RewriteInfo`, `AutosquashPlan`, `SequencePlan`, `ResetPlan`, `BackupListResponse`, `MergeRelationship`

#### [NEW] ui/src/lib/api/transport.ts
Unified dual-mode transport adapter:
- Detects `window.__TAURI__?.core?.invoke` (`isNative`).
- Implements `transportFetch(path, options)` that **honors `AbortSignal` in both HTTP and Tauri IPC modes** (rejecting immediately on abort before/after `invoke('desktop_request', ...)`).
- Implements `createCancellableReadJob(cancelEndpoint)` generating 16-byte hex `requestId`s, wiring `AbortController`, and posting `/api/history/cancel` or `/api/file-list/cancel` on supersede or unmount.
- Wraps native Tauri commands: `openNativeRepository()`, `chooseNativeDirectory(purpose, initialPath)`, `saveNativePatchSeries(checkout, commits)`, `saveNativeFilePatch(checkout, area, paths, token)`, `rememberNativeCheckout(id)`, `revealNativeRepository(id)`, and native `branchwork://open-repository` & `branchwork://switch-repository` event listeners.

#### [NEW] ui/src/lib/api/client.ts
Typed endpoint methods for `/api/workspace` and `/r/{checkout}/api/*` (`getStatus`, `getActionState`, `getHistory`, `getCommitParents`, `getCommitFiles`, `getCommitDiff`, `getWorktreePatch`, `stageHunk`, `mutateIndex`, `commit`, `previewAmend`, `discardUnstaged`, `discardHunk`, `deleteUntracked`, `filePatch`, `compare`, `inspect`, `tags`, `stashes`, `worktrees`, `network`, `networkProgress`, `rewrite`, `reset`, `createBranch`, `runAction`).

#### [NEW] ui/src/lib/git/graph.ts, patch.ts, conflict-blocks.ts, file-tree.ts
Pure, unit-tested TypeScript modules:
- `graph.ts`: Multi-lane commit DAG layout (`computeCommitGraph(rows)`) outputting typed lane paths & nodes (replacing the 1,500-char one-liner `makeGraph`).
- `patch.ts`: Unified diff hunk parser (`parsePatch`, `planPatchPages`, `rawPatchRanges` with UTF-16 surrogate-pair safety) producing structured split (`Before`/`After` pairs) and unified rows with stable line numbers and hunk offsets—eliminating raw HTML string assembly and fixing the `patchText` `ReferenceError` permanently by keeping typed file context on every patch model.
- `conflict-blocks.ts`: Typed port of conflict marker parsing and CRLF-preserving `applyTextEdit`.
- `file-tree.ts`: Hierarchical folder tree builder, search filter, and 50/100-item client paginator.

---

### 4. Reactive Svelte 5 Stores (`ui/src/lib/stores/`)

#### [NEW] ui/src/lib/stores/router.svelte.ts
Reactive SPA router using Svelte 5 `$state`:
- Tracks `route`: `{ page: 'workspace' } | { page: 'checkout'; checkoutId: string; initialView?: 'history' | 'changes' | 'recovery' | 'outgoing' | 'incoming' | 'remotes' }`.
- Syncs cleanly with URL (`pushState` / `popState`) in browser mode (`/r/<id>/` vs `/`) and remembers `branchwork.last-checkout` + `remember_checkout` in Tauri desktop mode.

#### [NEW] ui/src/lib/stores/preferences.svelte.ts
Diff-checked `localStorage` / `sessionStorage` persistence (never writes to storage unless JSON actually changed):
- `rowDensity` (`'compact' | 'standard' | 'relaxed'`), `drawerCollapsed`, `diffLayout` (`'auto' | 'split' | 'unified'`), pane widths, per-checkout saved view/branch/filters/cursors/scroll/diff-selection, pinned/recent branches, tag sort/open state, and commit message drafts.

#### [NEW] ui/src/lib/stores/workspace.svelte.ts
Manages saved repositories, priority-queued background status summary workers (`concurrency = 4` with interactive filter reservation), workspace filters, add/discover/clone/sample actions, and transfer progress updates.

#### [NEW] ui/src/lib/stores/checkout.svelte.ts
Scoped reactive store for the active checkout:
- Separates concerns so **staging/unstaging a file updates `status`, `changedFiles`, and `activePatch` without unmounting `<CommitComposer>` or resetting `<textarea>` undo history**.
- Coordinates branch catalog indexing (`branchesByName`, `branchesByRef`, `tipsByCommit`), history paging & cancellation, commit inspector selection, sync state (`refreshCurrentBranchSync`), and conditional transfer progress polling (active *only* while a remote transfer is in flight and `!document.hidden`, eliminating idle 1.2s/1.5s polling and `localStorage` thrashing).

#### [NEW] ui/src/lib/stores/toast.svelte.ts
Top-layer toast queue (`notify`, `notifyError`, `dismissToast`) rendered at `z-[100]` above all modals and diff overlays.

---

### 5. Locked Design System Primitives (`ui/src/lib/components/ui/`)

#### [NEW] Core UI Components (`ui/src/lib/components/ui/*.svelte`)
- `Button.svelte`: Variants (`primary`, `secondary`, `ghost`, `danger`, `positive`), sizes (`sm`, `md`), dedicated `icon` snippet/prop + label + trailing `<Kbd>` or count badge so dynamic label updates never clobber icons.
- `IconButton.svelte`: `28×28px` (`md`) and `24×24px` (`sm`) icon button wrapped with Bits UI `Tooltip` (`label` + `shortcut`) and optional floating badge dot.
- `PaneHeader.svelte`: Locked `h-10` (`40px`), `px-3`, `border-b border-line` bar with leading icon/title, count pill, and trailing action cluster.
- `Select.svelte`: Bits UI `Select` with consistent `h-7`/`h-8` trigger, Lucide `ChevronDown`, and elevated `bg-raised` menu with check indicator.
- `SegmentedControl.svelte`: Bits UI `ToggleGroup` capsule (`1px` border, active `bg-selection text-accent`).
- `Disclosure.svelte`: Collapsible section with uniform `ChevronRight` rotation, title, optional count pill, and trailing header action slot.
- `Modal.svelte`: Bits UI `Dialog` with standardized widths (`sm` / `md` / `lg` / `xl` / `fullscreen`), header (`title` + repo/branch context subtitle + close `IconButton`), scrollable body, inline `role="alert"` error block, busy-cancel guard, and focus restoration.
- `Menu.svelte` (`ActionContextMenu.svelte` & `ActionDropdown.svelte`): Bits UI `ContextMenu` and `DropdownMenu` supporting both right-click, `Shift+F10`, and trigger buttons from a single declarative `MenuItem[]` schema (supporting submenus, icons, `<Kbd>`, and disabled-reason hints).
- `PaginationBar.svelte`: Unified compact pager (`Prev` / `Next` icon group, range/page status, optional `Page` jump input).
- `SplitPanes.svelte`: Wrapper around Paneforge `PaneGroup` / `Pane` / `PaneResizer` with keyboard arrow/Home/End resizing and persisted pane sizes.
- `Badge.svelte`, `FileStatusBadge.svelte`, `Kbd.svelte`, `SearchInput.svelte`, `EmptyState.svelte`, `ToastViewport.svelte`.

---

### 6. Application Views & Full-Parity Workflow Modals (`ui/src/lib/views/` & `modals/`)

#### [NEW] Workspace Overview (`ui/src/lib/views/workspace/`)
- `WorkspaceView.svelte`: Header bar, summary metrics (`need attention`, `without alerts`, checking status), filter toolbar (`/` search, `Select` status filter, `Needs attention` checkbox, `SegmentedControl` row density), `WelcomeCard.svelte` empty state, `RepoCard.svelte` rows with deep-link status chips and `Forget` action, `ManageReposSidebar.svelte` (`Add`, `Discover` + candidates list, `Clone`), and `SampleRepoModal.svelte`.

#### [NEW] Checkout Shell & Sidebar (`ui/src/lib/views/checkout/`)
- `CheckoutShell.svelte`: `TopBar.svelte` (brand, repo switcher trigger & `⌘K` palette, checked-out branch picker trigger + `+` new branch button, transfer status indicator, `BranchSyncCluster.svelte`, refresh, `?` shortcuts), `ActivityRail.svelte`, `OperationBanners.svelte` (Recovery banner, Detached HEAD banner, Cherry-pick & Reset recovery receipts), responsive `<880px` slide-over drawer & single-pane detail navigation, and `ExplorerSidebar.svelte` (`BranchesSection.svelte`, `TagsSection.svelte`, `StashesSection.svelte`, `SavedReposSection.svelte`).

#### [NEW] Commit History & Diffs (`ui/src/lib/views/history/` & `diff/`)
- `HistoryView.svelte`: `<PaneHeader>` with search (`/`), filter drawer toggle + active count badge, and row density toggle; collapsible `HistoryFilterBar.svelte`; `CommitTable.svelte` + `CommitGraphCell.svelte`; bottom `HistoryToolbar.svelte` (`PaginationBar` + `Back to located commit` + batch commit selection controls); right-hand `CommitInspector.svelte` (commit metadata, parent selector, tags link, tree browser button, changed-files search + folder filter + paged file list).
- `DiffViewer.svelte` & `CommitDiffOverlay.svelte`: Structured split/unified code viewer (CSS `@container` responsive auto-collapse + manual Split/Unified toggle), sticky `Find in diff` bar & patch-page jumper, hunk header actions (`Copy hunk`, `Stage/Unstage hunk`, `Discard hunk`, `Stage/Unstage selected lines`), and committed line-range selector for `Blame` & `Line history`.

#### [NEW] Local Changes (`ui/src/lib/views/changes/`)
- `LocalChangesView.svelte`: Left `ChangedFilesPane.svelte` (`<PaneHeader>` with List/Tree `SegmentedControl`, folder expand/collapse, multi-select toggle; collapsible search & area/status/partially-staged filter sub-bar; `Conflicted`, `Unstaged`, and `Staged` file/tree groups with inline stage/unstage buttons and batch toolbar) + persistent `CommitComposer.svelte` (textarea with intact undo history, commit/amend/review-staged/push actions) + right `WorktreeDiffPane.svelte`.

#### [NEW] Workflow Modals (`ui/src/lib/modals/*.svelte`)
All 22 Git workflow dialogs built on `<Modal>` and `<Select>`:
1. `RepoSwitcherModal.svelte` (`⌘K` / `Ctrl+K` command palette)
2. `BranchPickerModal.svelte` (switch branch, compare with branch, containing branches, branches at commit, worktree branch)
3. `CreateBranchModal.svelte` & `SwitchBlockedModal.svelte`
4. `GitOperationModal.svelte` (`tag`, `checkout`, `merge` with relationship preview, `rebase`, `cherry-pick`, `revert` with mainline parent selector, `fixup`, `squash`, `reword`, `undo`, `rename`, `delete`)
5. `AmendCommitModal.svelte`
6. `DiscardConfirmModal.svelte` (single/bulk unstaged discard, hunk discard, untracked file deletion)
7. `FilePatchExportModal.svelte` (staged / unstaged / combined patch review & native save / browser download)
8. `BatchSeriesModal.svelte` (cherry-pick series, cherry-pick to another branch, revert series, export `.mbox` with reorder controls)
9. `ConflictEditorModal.svelte` (3-way Base/Ours/Theirs viewer + pairwise diff + block-by-block Ours/Theirs/Both resolver)
10. `RecoveryModal.svelte` (`Continue`, `Skip commit`, `Abort` review)
11. `InteractiveRebaseModal.svelte` (`sequence` planner up to 500 commits, expand earlier commit, jump/move position, inline reword)
12. `AutosquashModal.svelte`, `QuickRewriteModal.svelte`, `ResetModal.svelte`, `HistoryBackupsModal.svelte`
13. `CompareRevisionsModal.svelte` (tip vs. merge-base, swap sides, file filter, expandable file patch pagers)
14. `BranchDivergenceModal.svelte` (unique commits & upstream tracking commits + inline commit diff drill-down)
15. `RevisionTreeModal.svelte` (recursive tree/folder search & blob viewer at revision)
16. `LineInspectionModal.svelte` (Blame & Line History)
17. `FolderFilterModal.svelte` (changed-file directory filter for commit inspector)
18. `NetworkActionModal.svelte` (fetch/update/pull-rebase/pull-merge/switch-update/switch-rebase/push/push-lease + Sync Blocked recovery + Publish branch + Delete remote branch)
19. `RemoteSettingsModal.svelte` & `StaleTrackingModal.svelte`
20. `StashPreviewModal.svelte`, `StashActionModal.svelte`, `StashPickerModal.svelte`
21. `WorktreesModal.svelte` & `BranchCleanupModal.svelte`
22. `KeyboardShortcutsModal.svelte` (`?`)

---

### 7. Legacy Cleanup, CI Workflows & Tests

#### [DELETE] Legacy Root Frontend Files
Delete the 19 superseded root files once `ui/` is wired and verified:
- [index.html](file:///home/antigravity/qduc/branchwork/index.html), [workspace.html](file:///home/antigravity/qduc/branchwork/workspace.html), [ui.css](file:///home/antigravity/qduc/branchwork/ui.css), [desktop.css](file:///home/antigravity/qduc/branchwork/desktop.css)
- [icons.js](file:///home/antigravity/qduc/branchwork/icons.js), [desktop.js](file:///home/antigravity/qduc/branchwork/desktop.js), [workspace.js](file:///home/antigravity/qduc/branchwork/workspace.js), [batch.js](file:///home/antigravity/qduc/branchwork/batch.js), [objects.js](file:///home/antigravity/qduc/branchwork/objects.js), [network.js](file:///home/antigravity/qduc/branchwork/network.js), [rewrite.js](file:///home/antigravity/qduc/branchwork/rewrite.js), [recovery.js](file:///home/antigravity/qduc/branchwork/recovery.js), [conflict-blocks.js](file:///home/antigravity/qduc/branchwork/conflict-blocks.js), [inspect.js](file:///home/antigravity/qduc/branchwork/inspect.js), [tags.js](file:///home/antigravity/qduc/branchwork/tags.js), [stashes.js](file:///home/antigravity/qduc/branchwork/stashes.js), [worktrees.js](file:///home/antigravity/qduc/branchwork/worktrees.js), [branch-picker.js](file:///home/antigravity/qduc/branchwork/branch-picker.js), [branch-cleanup.js](file:///home/antigravity/qduc/branchwork/branch-cleanup.js)

#### [MODIFY] [tests/native_linux_smoke.py](file:///home/antigravity/qduc/branchwork/tests/native_linux_smoke.py)
Update WebDriver assertions for the unified Svelte 5 SPA (SPA navigation instead of `workspace.html` pathname checks, Bits UI Dialog/Select/Dropdown ARIA roles, while preserving every end-to-end Git workflow assertion: native GTK folder pickers, `Ctrl+O`, `Ctrl+K`, branch switch, branch comparison, merge review, file comparison, hunk/line staging, pre-commit hook failure, commit draft preservation, pane splitter resizing, window relaunch diff restoration, `<880px` compact mode, worktree creation, clone, stash, partial-stage discard, diverged force-push-with-lease, untracked deletion, and Detached HEAD recovery).

#### [MODIFY] [.github/workflows/desktop.yml](file:///home/antigravity/qduc/branchwork/.github/workflows/desktop.yml), [.github/workflows/installers.yml](file:///home/antigravity/qduc/branchwork/.github/workflows/installers.yml) & [README.md](file:///home/antigravity/qduc/branchwork/README.md)
Add Node and pnpm setup + `pnpm -C ui install --frozen-lockfile`, `pnpm -C ui run check`, `pnpm -C ui test`, and `pnpm -C ui run build` steps in CI and document the frontend dev/build commands in `README.md`.

---

## Verification Plan

### Automated Tests

1. **TypeScript & Svelte 5 Strict Type Check:**
   ```bash
   pnpm -C ui run check
   ```
2. **Frontend Unit & Component Test Suite (Vitest):**
   ```bash
   pnpm -C ui test
   ```
   Covers `conflict-blocks.ts` (including CRLF preservation and ambiguous markers), `patch.ts` (split/unified diff pairing, 300-line / 64 KB pagination, UTF-16 surrogate pairs, hunk context), `graph.ts` (merge/branch DAG lanes), `file-tree.ts`, transport `AbortSignal` cancellation, and core Svelte 5 UI primitives.
3. **Production Vite Bundle Build:**
   ```bash
   pnpm -C ui run build
   ```
4. **Rust Shared Backend & Workspace Integration Suite (100+ tests):**
   ```bash
   cargo test --locked
   ```
5. **Native Tauri Desktop Build & End-to-End WebKitGTK Smoke Suite:**
   ```bash
   cargo build --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
   dbus-run-session -- python3 tests/native_linux_smoke.py
   ```
6. **Visual UI Verification in Browser Subagent:**
   Start the standalone server (`cargo run -- atlas`) against a `demo.py` fixture repository and inspect rendered Workspace, Commit History, Commit Diff, Local Changes, Context Menus, and Modals in both dark and light themes at desktop (`1280×820`) and compact (`760×620`) viewports to verify 40px header seam alignment, uniform `12px` column axes, and zero visual regressions.

### Manual Verification

1. Launch the desktop app (`src-tauri/target/debug/branchwork`) or browser server (`cargo run -- atlas`) and switch between two repositories via `⌘K` / `Ctrl+K`—confirming instant SPA transitions without page reload flash.
2. Check side-by-side pane headers in Commit History and Local Changes (with and without active filters) to confirm the `40px` horizontal header border aligns continuously across panes.
3. Stage/unstage files while typing a multi-step commit message in `<textarea>` and press `⌘Z` / `Ctrl+Z` to verify undo history stays intact.
4. Open a Commit Diff overlay and copy a file path or hunk patch—verifying the toast notification appears cleanly above the overlay.
