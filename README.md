# Branchwork

Branchwork is a desktop Git client for reviewing diffs, staging individual changes, and switching between repositories.

[**Linux**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-linux-x64.deb) · [**Windows (preview)**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-windows-x64-preview.exe) · [**macOS (preview)**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-macos-universal-preview.dmg)

The Windows installer is unsigned, and the macOS app hasn’t been notarized. Your system may show a warning or block the first launch.

Branchwork requires [Git 2.38 or later](https://git-scm.com/downloads). See the [latest release](https://github.com/qduc/branchwork/releases/latest) for supported systems and checksums.

Open a repository, clone one, or choose [**Try a sample…**](#practice-in-the-sample-repository) to practice making a commit.

To clone on desktop, enter the Git URL or local source path and click **Choose parent…**. If Branchwork can suggest a folder name, it selects the name for editing. A name you already typed takes priority. Check the full destination and click **Clone repository** to start.

![Branchwork’s Local Changes view showing a partially staged file, the remaining diff, and the commit box](docs/branchwork-local-changes.png)

## A quick tour

**Daily actions.** Pull, Push, Commit, Merge, Compare and Diff each take one click to start. Commit focuses the message box. Pull, Push and Merge open a review. Pull and Push show incoming and outgoing commits known locally. A dash means the count is unknown. Commit shows how many files are staged. Review the destination, commits, file totals and patches before confirming. Selecting one commit in Push previews its files. Push still sends all outgoing commits. If Pull discovers a different upstream tip, inspect the fetched changes and confirm again. Right-click an object or press Shift+F10 to see actions for that branch, commit, file, repository, tag or stash.

**Log.** Select a branch in the sidebar to filter history while staying on your current branch. To switch branches, use the branch name in the top bar. Move through commits with ↑ and ↓, press → to focus changed files, and press Enter to open a diff. Esc returns to the file and ← returns to the log. Use Back and Forward (Alt+← and Alt+→) to retrace selections. Branchwork remembers your place in each checkout during the session.

**Branches.** Hover over a submenu or press Right Arrow to open it beside the parent menu. Left Arrow or Esc goes back one level. Right-click a Log row or press Shift+F10 to see the branches pointing at that commit. For a shared tip, open **Branches (N)** and choose a branch by name. Remote-tracking branches are marked **Remote**. Use **Left** or **Esc** to go back one level. Choose **Checkout branch** to switch or **Merge into…** to review the named destination. Under **Branch actions**, **Push…** reviews the selected local branch without switching, and **Set upstream…** opens Remotes with that branch selected.

Right-click a branch to favorite it, or a section to group names by slash. Filter branches by merge status and check where a branch is already in use. Alt+P switches to the previous local branch in this session.

![Branchwork’s commit history in dark mode, showing the branch graph, the commit list, and the details of the selected commit](docs/screens/history.png)

**Diffs.** Commit diffs and local changes open side by side on a wide window and in one column on a narrow one. Press F7 to move between changes. In commit diffs, comparisons and stash previews, F8 steps through files. Hold Shift to go back. Ctrl+F or ⌘F searches the patch. These shortcuts also work from the active review tab. Focus a tab and press Delete to close it. On a Mac, either Delete or Forward Delete works.

Show the file list to mark files reviewed or hide it to focus on the patch. Select line numbers to blame a range or follow its history. Commit files share a preview tab. Pin one with Ctrl+Enter or ⌘Enter to keep it while opening another. Esc leaves the editor. Use **Reopen pinned diffs** to resume during the same session.

![A side-by-side diff of nearbyCards in src/cards.js with README.md marked reviewed](docs/screens/commit-diff.png)

**Conflicts.** When Git stops, choose **Review recovery**. Compare the available versions, keep one side or both for each conflict block, or edit the result before staging it.

![The conflict editor comparing the two proposed limits in cards.js above the editable result](docs/screens/conflict.png)

**Workspace.** Keep all your checkouts in one list and see at a glance which have changed files, unpushed commits, or an interrupted merge. If two checkouts share a name, look for their distinguishing folders in the switcher, the checkout header and Git reviews. Hover over the repository name to see its full path.

![The repository launcher showing changes in atlas, an interrupted merge and branches ahead of or behind their upstream](docs/screens/workspace.png)

## Using Branchwork

Press **/** to focus search in the Log or Local Changes. With text in the search field, press **Esc** to clear it and keep typing. The same shortcut clears the list filter in Stashes, Worktrees and History backups. In Stashes, press **Esc** again to leave the editor.

Open **Local Changes** to stage a file, hunk, or individual line. For a partially staged file, use **Show staged** or **Show unstaged** in the diff to switch sides. The unstaged preview is read-only during staged review. Committing returns you to your saved file filter. Press Space on a file or drag between groups to stage or unstage. Double-click or press F4 to expand the diff. Esc restores the panes. Choose **Follow staged**, **Next unstaged** or **Keep preview** for whole-file staging. Undo is available for newly staged whole files while the index and branch still match and the targets are visible.

After a successful commit, **Push…** opens review for the current branch. **Sync** includes fetch and additional integration options.

If someone pushes while you review, choose **Fetch & review changes** to inspect the new commits. Fetch leaves your local branch in place. Choose **Review pull…** to integrate incoming work, then reopen Push. If the configured destination changes, choose **Review again** to inspect the new address before contacting it.

**Status bar.** Click the branch, sync counts or changed and staged totals to open the corresponding view. Click the fetch time to fetch. Fetching is manual by default. Choose a 5, 15, 30 or 60 minute interval for the current checkout, branch and upstream. Scheduled fetches skip hidden windows, busy operations and dialogs.

Press **?** outside text fields to search keyboard shortcuts. **Find action** (Ctrl+Shift+P or ⌘Shift+P) searches checkout commands, including hidden ones. Right-click a command to assign a shortcut. Right-click the daily toolbar background or select **Customize toolbar** to reorder or hide buttons, use icons only, and assign Alt+Shift+letter shortcuts. These settings apply across checkouts. Custom shortcuts stay inactive in text fields.

**Workspace layout** offers Review, Commit, History and Compact presets. Try one, adjust the columns, density and pane sizes, then name it and choose **Save layout**. Save multiple layouts per checkout and load them again after restarting. Right-click column headings to configure columns or drag them to reorder. **Reset to personal defaults** leaves saved layouts and the commit draft intact.

If storage is full or unavailable, a warning tells you that a layout change only took effect in this window. Once storage is available, saving or deleting a named layout in the same window retries pending changes. Do this before closing or reloading the window.

Drag a divider or focus it and use the arrow keys to resize a pane. Home and End move it to either limit. Double-click the divider or press Enter or Space to reset its size.

Branchwork uses your existing Git credentials. For a private HTTPS repository, set up your Git credential helper and complete any required sign-in. For SSH, use a key that your SSH agent can access and verify the host with your Git provider.

Git uses the checkout’s author settings and hooks. If your first commit stops because Git needs a name and email, the composer shows two commands. Run them from that checkout with your own details, then retry the commit. The staged files and message stay in place. **Git details** shows the original error.

Use **⌘O** on macOS or **Ctrl+O** on Windows and Linux to open repositories. Each one is immediately available in **⌘K** or **Ctrl+K**. For checkouts with the same name, look at the folder path. Switching back resumes the checkout’s view, including an open diff. Window size and saved layouts survive a restart. Save work you want to keep before quitting, including any unfinished messages or conflict resolutions.

## Build from source

Install stable Rust, Node.js 24 or newer with pnpm (via Corepack or `npm i -g pnpm`), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform. Install and verify the frontend dependencies, then build the desktop app.

    pnpm -C ui install --frozen-lockfile
    pnpm -C ui run check
    pnpm -C ui test
    cargo build --manifest-path src-tauri/Cargo.toml --features custom-protocol

Run `src-tauri/target/debug/branchwork` (`branchwork.exe` on Windows). For an installer or application bundle, install the Tauri CLI and run:

    cargo install tauri-cli --version "^2" --locked
    cargo tauri build

On Linux and macOS, `make build` makes a debug build and `make install` builds
and installs it for your user. Use `make install RELEASE=1` for an optimized build
or set `APP_DIR` to change the installation directory. On Linux, the Makefile
skips distro-specific packaging and installs the `branchwork` executable in
`~/.local/bin` by default. Run `~/.local/bin/branchwork`, or add that directory
to your `PATH` and run `branchwork`. On macOS it installs `Branchwork.app` in
`~/Applications`. Linux still requires the system libraries listed in the Tauri
prerequisites for your distro.

On Linux, drag empty space in the header to move the window or double-click it to maximize or restore. Open **File** with Alt+F or F10. To use your desktop’s window frame, check **File → Use System Title Bar (after restart)** and relaunch Branchwork. Uncheck it and relaunch to return to the integrated header. For a single launch, run `BRANCHWORK_NATIVE_TITLEBAR=1 branchwork`.

For frontend development, `pnpm -C ui run dev` starts Vite with API proxying to the browser server. Cargo and the Tauri CLI both prepare the production bundle in `ui/dist/` as part of their builds. They reuse it while the frontend inputs and bundle files match.

### Desktop validation

The Desktop validation workflow installs the locked frontend dependencies, checks and tests the frontend, builds `ui/dist/`, and runs the Git backend tests on Linux, macOS, and Windows. Its Linux job also launches the WebKitGTK app and checks the native layer only: the window and webview, the IPC bridge, the GTK folder pickers, the **Ctrl+O** menu accelerator, and the window size, saved repositories and recents a relaunch restores. It never reads the app's DOM, so UI changes don't break it; UI behavior is covered by the frontend tests. To run that check locally on Linux, install WebKitWebDriver, Xvfb, xdotool, and `dbus-run-session`.

    cargo build --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
    dbus-run-session -- python3 tests/native_linux_smoke.py

To check the handoff between the native picker and the in-app switcher, run the following UI test with the same prerequisites. It opens two disposable repositories and checks the draft, caret and Git state after switching back and forth.

    dbus-run-session -- python3 tests/native_linux_switch.py

On macOS and Windows, use two disposable checkouts created with `demo.py` for the desktop acceptance checks.

1. Launch the installed app from the Dock or Start menu and use **⌘O** or **Ctrl+O**. Verify the OS folder picker opens and the active repository and branch update when you choose a checkout.
2. Stage and commit one hunk from `src/filters.js`. Verify the other hunk in that file and the edits to `docs/trails.md` are still listed under Local Changes.
3. Open the new commit's diff and use **⌘K** or **Ctrl+K** to switch to the other checkout and back. Verify the same diff reopens. Open the switcher again and press **Esc** to verify focus returns to the diff.
4. Check right-click and **Shift+F10** menus, arrow-key navigation, and the system copy shortcut. Switch the OS between light and dark mode and verify the app and its focus indicators in each mode.
5. Resize the window and its panes, quit, and relaunch. Verify Branchwork restores the checkout, window size and pane widths. Check that a saved layout can still be loaded.

The [Desktop installers workflow](.github/workflows/installers.yml) builds installers as GitHub Actions artifacts. To publish a version, push a tag such as `v0.1.1` from the commit you want to release. The workflow takes the app version from the tag, runs the backend checks on all three platforms, and smoke-tests the Linux package. After every job passes, it publishes the installers, release notes, and SHA-256 checksums together.

## Browser sample

Install Git. From the extracted folder, create the sample repository with Python 3:

    python3 demo.py atlas

Install stable Rust and Node.js 24 or newer with pnpm, then run the following commands.

    pnpm -C ui install --frozen-lockfile
    cargo run --release -- atlas

The browser server listens on loopback by default. Open the local address printed in the terminal. The workspace opens with Atlas in the repository list. Use **Add repository** to enter a checkout path, **Find repositories** to search a parent folder, or **Clone a repository** to create a checkout. Open a checkout from the workspace, or use the repository name in the checkout header to switch. Use a disposable clone for your first trial. Staging and committing update the real index and history, and Git uses the checkout’s configured identity and hooks.

The workspace opens the saved list immediately and checks each checkout’s status in the background. Search by repository name, path, or branch, or use **Needs attention** to see changed files, ahead and behind counts for locally known upstreams, and interrupted Git operations. Each browser tab stays on the checkout it opened. Branchwork saves the list under the user’s state directory. Set `BRANCHWORK_WORKSPACE` to use a different file. On a non-loopback listener, set `BRANCHWORK_WORKSPACE_ROOT` to a folder you intend to expose to the workspace so users can add and discover checkouts there.

Filter by interrupted operations, local changes, commits to push or pull, or unavailability. Use ↑ and ↓ to navigate and Enter to open. If a folder is missing, restore it and choose **Retry**, or forget its saved entry. Forgetting a repository leaves the files on disk.

## Practice in the sample repository

In an empty desktop workspace, choose **Try a sample…** and **Choose parent…**. Check the proposed folder name, edit it if you like, then choose **Create sample**. This creates a real local repository with its own Git identity, two commits and a `practice` branch.

1. In the Log, select a commit and open a changed file. Press Esc to return to the same spot.
2. Open **Local Changes** and select `README.md` (or `src/filters.js` in the browser sample from `demo.py`). Stage just one of the two hunks.
3. Choose **Review staged**, enter a message and commit. The other hunk stays in Local Changes. Choose **View commit** to see exactly what you recorded.

## Choose exactly what to commit

In **Local Changes**, press **/** to find a file. Move with ↑ and ↓ and use Space to stage or unstage a file. For a text patch, use the controls on a hunk or select changed lines within that hunk. **Review partially staged** lets you check what stays behind.

A commit includes the entire index, including files staged before opening Branchwork. If filtering, folding a folder or reviewing only partial files hides any staged files, the composer shows how many are hidden. Choose **Review all staged** to check them before committing. The original filter returns after the commit.

You can stage files in a terminal while Branchwork is open. A status refresh uses a private copy of the Git index. If the staged contents differ from the reviewed version when you click Commit, Branchwork stops and keeps your message. Check the updated diff before trying again.

Use **Select files** or Ctrl+A (⌘A on macOS) from a file row. Each group acts on its visible checked files. Check the hidden count after filtering or folding a folder. **Deselect hidden** keeps only the visible selection.

Use **Export patch** for a file or **Export selected** for the visible checked files in a group. For a partially staged file, choose **Export staged + unstaged patch…** to combine both parts of the selected paths. During staged review, exports include only staged changes. When applying separate patches with `git apply`, apply the staged one first. Export leaves the index untouched.

To revise the last commit, right-click the current tip in **Log** and choose **More history actions → Undo latest commit…**. Commit or unstage any other staged changes first. Undo normally returns the edits unstaged. Choose **Keep changes staged and open Local Changes** to review the recovered edits separately from later work in the same files. This also restores the commit message if your draft is empty.

To amend instead, turn on **Amend** in the composer. Review the message and decide whether to include staged changes. Turning Amend off brings back your ordinary draft. If the branch tip changed, review the new commit before trying again.

## Find and compare revisions

In the **Log**, search for a subject, author, commit ID or ref. Combine this with a branch, author, path, date range or merge filter. Turn on **First parent only** to follow the main line through merges. Choose **Apply** or press Enter in a text field to run the filter. **Cancel** or Esc closes the form and keeps the current results. Use the page controls to explore older results. Clear the text search to jump to a page or use **Locate commit** with a full commit ID.

Select a commit to search its changed files. **Filter by folder** accepts a path relative to the repository. For a merge commit, choose a parent to compare against.

Use **Browse tree** to see files at that commit, including files it didn’t change. Search a folder and its subfolders, then open a file. Click a line or select text and choose **Inspect lines** to see who last changed it. Adjust **Start line** and **End line** for a range of up to 200 lines. Choose **Show line history** to follow those lines across commits. Return to the file tab and use **Back to results** to pick up the search.

In **Compare**, enter the two revisions. **Compare tips** shows the difference between their snapshots. **Changes since common ancestor** shows what the **To** side introduced since the split. **Compare commits** lists commits unique to either side, even when both trees contain the same files. Switch directions to investigate the other side. Each side remembers its own page, commit, parent and file while you review that pair.

To compare two Log rows, select one and right-click the other. Choose **Compare with selected** followed by the short ID, or **Compare with HEAD** when the first one is the current tip. **Compare with working tree** shows tracked changes. Choose **Refresh comparison** after editing files outside Branchwork.

## Move between tasks

Selecting a branch in the sidebar filters the Log. Use the checked-out branch in the header to **switch**. In **Tags**, search by name or sort by version. Right-click a tag to locate its commit, browse its tree, compare it or create a branch.

If local edits block a switch, choose **Review Local Changes**. The destination stays visible while you commit or use **Stash changes…**. Check **Include untracked files** to set those aside too. Choose **Retry switch** when ready. If the destination moved, choose **Review branches…** and check the new tip.

Each branch keeps its own commit draft and cursor within this checkout session. An existing draft stays with the first local branch opened after the upgrade. To resume, switch back with **Alt+P** outside a text field. In a clean Local Changes view, choose **Review stashes…**, check the saved files and use **Apply and keep…** to restore the index and working files while keeping the stash.

In a stash preview, check the **staged**, **unstaged** and **untracked** labels. One path can have more than one saved version. Review the files before applying or dropping the stash.

**Worktrees** lists linked checkouts by branch, path and commit. Filter for locked, missing or detached checkouts. Add a worktree on a free local branch, a new branch or a detached revision. In the desktop app, **Choose parent folder…** helps fill in the path. **Remove worktree** deletes an eligible checkout folder and its saved entry.

## Resolve an interrupted operation

If an ignored file could be overwritten during a merge or replay, move it somewhere safe. Choose **Review again** and check the updated preview before confirming. If Git cannot check all possible directory moves in a large change, Branchwork stops before applying it.

Choose **Review recovery** and open a conflicted file. Compare the available versions, resolve recognized blocks or edit the text. You can also edit in another editor and return to review the working copy. Check the result before staging it. If the working file is missing, **Stage deletion** records its removal. An empty file still counts as a file.

A draft resolution stays in memory during the session. If another edit appears, compare it with your draft and choose which one to use. Replacing a draft with a whole file requires confirmation. If you intentionally leave conflict markers, check the override and choose **Stage with markers**. Editing the result clears that choice.

After staging, follow the next unresolved file. For a merge, check the destination and incoming commit IDs, then expand the staged file count to see what will be included. **Commit merge** records all staged changes and leaves unstaged edits alone. Even if the result matches the current branch, a merge commit still records the joined histories.

For a rebase, cherry-pick or revert, choose **Continue**. A rebase can stop again on another commit. Read the confirmation before skipping a commit or aborting the operation.

## Change local history

**Squash through HEAD…** combines the selected commit and every later commit through the current tip. Review the list from oldest to newest. It includes commits hidden by Log filters.

Right-click a commit or use **Commit actions** in its details. Under **More history actions**, **Review autosquash…** shows where fixup and squash commits will fold. **Edit history…** starts a plan at the selected commit and includes the rest of the branch through HEAD. Use **Up** and **Down** to reorder and choose Pick, Reword, Squash, Fixup or Drop for each row. Review the whole range before applying. The planner supports up to 500 linear commits on a clean local branch. Publication checks use local remote-tracking refs and tags.

**Reset to this commit…** lets you choose what moves. Soft keeps staging and working files. Mixed keeps working files and requires a clean staging area. Keep stops if the checkout would overwrite local edits. Hard replaces tracked files after saving existing tracked edits in a stash. To go back, open **History backups**, inspect the previous tip with **View commit**, then choose **Reset to this backup…**. Review any saved edits in **Stashes** separately.

For a series, use **Select commits**, then **Batch actions**. Check up to 50 commits, including any hidden by the current filter or page. Review their order before cherry-picking, reverting or exporting a mailbox for `git am`. Act on merge commits individually to choose a mainline parent.

Use **Cherry-pick to another branch** from a commit's actions or the commit selection toolbar to copy commits to an inactive local branch. Branchwork replays them in a temporary worktree, then advances the destination only if every commit applies and the reviewed branch tip still matches. Your current branch, index, and working files stay in place. For conflicts, open the destination in its own checkout and use the regular cherry-pick flow.

## Manage branches and remotes

Open **Clean up merged branches…** from the sidebar or **Find action**. Search by branch name, upstream, or commit subject. You can select up to 25 merged local branches across searches. **Deselect hidden** limits your selection to the current results. **Review deletion** shows the full selection. Branchwork checks the reviewed tips again before deletion, and Git can keep a branch that its upstream has yet to merge.

In **Remotes**, choose a remote and select **Review stale tracking branches…** to remove local tracking references for branches the server no longer advertises to your account. The review shows which local branches use each ref as their upstream. Only checked references visible in the current results will be removed. This action supports a remote with the standard branch-only fetch mapping into its own tracking namespace. Branchwork checks the remote again before applying the review.

Use **Sync** to fetch or to review integration for the current branch. **Merge** starts with Git’s fast-forward policy. For this merge alone, choose **Fast-forward when possible**, **Fast-forward only** or **Always create a merge commit**. To review the staged result, select **Stop before committing**, then use **Commit merge** or **Abort** in Finish merge. A fast-forward creates no merge commit. When merging a branch, the commit subject names it and the merge uses the exact commit you reviewed. If Branchwork cannot preview a configured merge option, it explains which setting needs attention. You can still use Git directly for that merge. If it has no upstream, **Push** offers publication. For an existing remote branch, choose **Review existing upstream…** to fetch and set up tracking in **Remotes**.

See [Branchwork actions](ACTIONS.md#reachability-map) for action routes and control placement. The same guide covers the JetBrains menu comparison and remaining gaps. Branchwork uses Git 2.38 or newer for its rebase options.

## Architecture

The browser and Tauri use the same Rust Git backend. Browser requests carry the checkout ID. Tauri calls the backend through the native bridge. The UI remembers navigation per checkout, while Git remains the source of truth for refs, the index, and interrupted operations.

The Log streams Git status into counts for the workspace badges and action checks. Local Changes loads the paths and reads the index tree needed to verify later staging and commit actions. Both views still ask Git to scan the checkout for current changes.

In-app mutations for linked worktrees share a lock keyed by their common Git directory. Separate repositories can run operations independently. Review tokens bind writes to the Git state shown in the confirmation, and Git supplies its own locking for changes made by other processes.

The interactive rebase planner uses Git’s sequencer for both replay and recovery. During a pause, worktree-local refs keep the reviewed message edits available to Git, even during garbage collection. Branchwork clears those refs when its recovery flow finishes.

The recovery banner gets its conflict list from unmerged index entries. A file review checks the operation and the selected path’s Git stages and working contents. Recovery decisions check the operation, staged snapshot and tracked working files again on submission. If the state changed, inspect the updated recovery view before continuing.

History uses bounded caches for nearby pages and text searches. Changing refs invalidates old cursors. A cold jump or deep search still takes time proportional to the history traversed. The Log limits visible ref labels while searches can match all of a commit’s refs.

Comparisons pin revisions to object IDs. Changed-file searches cover both paths of a detected rename. Git streams large patches to the backend. The client can assemble multiple pages for a single patch, checking the snapshot between requests. Large text patches still consume memory and rendering time. Hunk and line staging validate the reviewed change before modifying the index.

Tag searches walk refs. Date sorting asks Git to read tag dates. The backend resolves commit targets for the visible page and the exact match.

Revision browsing reads each tree page from Git using the selected commit ID. Folder, search, and pagination state stay tied to that snapshot. Large recursive searches still traverse the requested tree, and the server returns one page at a time.

Branchwork uses Git’s existing commit graph when available. On a disposable 100,000-commit fixture, writing a commit graph cut an ordinary Git history page from about 560 ms to 65 ms. Scanning the full history for a rare text match still takes a full traversal. Branchwork leaves commit-graph maintenance to Git.
