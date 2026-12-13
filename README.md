# Branchwork

Branchwork is a desktop Git client for reviewing diffs, staging individual changes, and switching between repositories.

[**Linux**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-linux-x64.deb) · [**Windows (preview)**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-windows-x64-preview.exe) · [**macOS (preview)**](https://github.com/qduc/branchwork/releases/latest/download/branchwork-macos-universal-preview.dmg)

The Windows installer is unsigned, and the macOS app hasn’t been notarized. Your system may show a warning or block the first launch.

Branchwork requires [Git 2.38 or later](https://git-scm.com/downloads). See the [latest release](https://github.com/qduc/branchwork/releases/latest) for supported systems and checksums.

Open a repository, clone one, or choose **Try a sample** to make your first commit in a practice repository.

![Branchwork’s Local Changes view showing a staged file, the remaining diff, and the commit box](docs/branchwork-local-changes.png)

## A quick tour

**Daily actions.** Pull, Push, Commit, Merge, Compare and Diff each take one click to start. Commit focuses the message box. Pull, Push and Merge open a review. Pull and Push show incoming and outgoing commits known locally. Commit shows staged files. Review the destination, commits, file totals and patches before confirming. If Pull discovers a different upstream tip, inspect the fetched changes and confirm again. Right-click an object or press Shift+F10 to see actions for that branch, commit, file, repository, tag or stash.

**Log.** Select a branch in the sidebar to filter history while staying on your current branch. To switch branches, use the branch name in the top bar. Move through commits with ↑ and ↓, press → to focus changed files, and press Enter to open a diff. Esc returns to the file and ← returns to the log. Use Back and Forward (Alt+← and Alt+→) to retrace selections. Branchwork remembers your place in each checkout during the session.

**Branches.** Right-click a branch to favorite it, or a section to group names by slash. Filter branches by merge status and check where a branch is already in use. Alt+P switches to the previous local branch in this session.

![Branchwork’s commit history in dark mode, showing the branch graph, the commit list, and the details of the selected commit](docs/screens/history.png)

**Diffs.** Commit diffs and local changes open side by side on a wide window and as one column on a narrow one. With focus in the diff, press F7 or Shift+F7 to move between changes. In a commit diff, F8 and Shift+F8 step through files. Show the file list to mark files reviewed or hide it to focus on the patch. Select line numbers to blame a range or follow its history. Commit files share a preview tab. Pin one with Ctrl+Enter or ⌘Enter to keep it while opening another. Esc returns to the log. Use **Reopen pinned diffs** to resume during the same session.

![A side-by-side diff of nearbyCards in src/cards.js with README.md marked reviewed](docs/screens/commit-diff.png)

**Conflicts.** When a merge, rebase, or cherry-pick stops, compare the common base, Ours, and Theirs, then keep one side or both for each conflict block.

![The conflict editor showing the common base, Ours, and Theirs above the resolved text](docs/screens/conflict.png)

**Workspace.** Keep all your checkouts in one list and see at a glance which have changed files, unpushed commits, or an interrupted merge.

![The repository launcher showing atlas on main with two local changes](docs/screens/workspace.png)

## Using Branchwork

Open **Local Changes** to stage a file, hunk, or individual line. Press Space on a file or drag between groups to stage or unstage. Double-click to expand the diff. Choose **Follow staged**, **Next unstaged** or **Keep preview** for whole-file staging. Undo is available for newly staged whole files while the index and branch still match and the targets are visible.

After a successful commit, **Push…** opens review for the current branch. **Sync** includes fetch and additional integration options.

**Status bar.** Click the branch, sync counts or changed and staged totals to open the corresponding view. Click the fetch time to fetch. Fetching is manual by default. Choose a 5, 15, 30 or 60 minute interval for the current checkout, branch and upstream. Scheduled fetches skip hidden windows, busy operations and dialogs.

**Find action** (Ctrl+Shift+P or ⌘Shift+P) searches checkout commands, including hidden ones. Right-click a command to assign a shortcut. Right-click the daily toolbar background or select **Customize toolbar** to reorder or hide buttons, use icons only, and assign Alt+Shift+letter shortcuts. These settings apply across checkouts. Custom shortcuts stay inactive in text fields.

**Workspace layout** offers Review, Commit, History and Compact presets. Try one, adjust the columns, density and pane sizes, then name it and choose **Save layout**. Save multiple layouts per checkout and load them again after restarting. Right-click column headings to configure columns or drag them to reorder. Double-click a divider or focus it and press Enter to reset its size. **Reset to personal defaults** leaves saved layouts and the commit draft intact.

Branchwork uses your existing Git credentials. For a private HTTPS repository, set up your Git credential helper and complete any required sign-in. For SSH, use a key that your SSH agent can access and verify the host with your Git provider. Git identity and hooks from the repository also apply to commits made in Branchwork.

Use **⌘O** on macOS or **Ctrl+O** on Windows and Linux to open repositories. Use **⌘K** or **Ctrl+K** to search your saved checkouts. Branchwork remembers the window size, pane widths, and last view for each checkout.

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

For frontend development, `pnpm -C ui run dev` starts Vite with API proxying to the browser server. Cargo and the Tauri CLI both prepare the production bundle in `ui/dist/` as part of their builds. They reuse it while the frontend inputs and bundle files match.

### Desktop validation

The Desktop validation workflow installs the locked frontend dependencies, checks and tests the frontend, builds `ui/dist/`, and runs the Git backend tests on Linux, macOS, and Windows. Its Linux job also launches the WebKitGTK app and checks the native layer only: the window and webview, the IPC bridge, the GTK folder pickers, the **Ctrl+O** menu accelerator, and the window size, saved repositories and recents a relaunch restores. It never reads the app's DOM, so UI changes don't break it; UI behavior is covered by the frontend tests. To run that check locally on Linux, install WebKitWebDriver, Xvfb, xdotool, and `dbus-run-session`.

    cargo build --locked --manifest-path src-tauri/Cargo.toml --features custom-protocol
    dbus-run-session -- python3 tests/native_linux_smoke.py

On macOS and Windows, use two disposable checkouts created with `demo.py` for the desktop acceptance checks.

1. Launch the installed app from the Dock or Start menu and use **⌘O** or **Ctrl+O**. Verify the OS folder picker opens and the active repository and branch update when you choose a checkout.
2. Stage and commit one hunk from `docs/trails.md`. Verify the remaining edits are still listed under Local Changes.
3. Open the new commit's diff and use **⌘K** or **Ctrl+K** to switch to the other checkout and back. Verify the same diff reopens. Open the switcher again and press **Esc** to verify focus returns to the diff.
4. Check right-click and **Shift+F10** menus, arrow-key navigation, and the system copy shortcut. Switch the OS between light and dark mode and verify the app and its focus indicators in each mode.
5. Resize the window and its panes, quit, and relaunch. Verify Branchwork restores the checkout, window size, pane widths, and diff.

The [Desktop installers workflow](.github/workflows/installers.yml) builds installers as GitHub Actions artifacts. To publish a version, push a tag such as `v0.1.1` from the commit you want to release. The workflow takes the app version from the tag, runs the backend checks on all three platforms, and smoke-tests the Linux package. After every job passes, it publishes the installers, release notes, and SHA-256 checksums together.

## Browser sample

Install Git. From the extracted folder, create the sample repository with Python 3:

    python3 demo.py atlas

Install stable Rust and Node.js 24 or newer with pnpm, then run the following commands.

    pnpm -C ui install --frozen-lockfile
    cargo run --release -- atlas

Open the local address printed in the terminal. The workspace opens with Atlas in the repository list. Use **Add repository** to enter a checkout path, **Find repositories** to search a parent folder, or **Clone a repository** to create a checkout. Open a checkout from the workspace, or use the repository name in the checkout header to switch. Use a disposable clone for your first trial. Staging and committing update the real index and history, and Git uses the checkout’s configured identity and hooks.

The workspace opens the saved list immediately and checks each checkout’s status in the background. Search by repository name, path, or branch, or use **Needs attention** to see changed files, ahead and behind counts for locally known upstreams, and interrupted Git operations. Each browser tab stays on the checkout it opened. Branchwork saves the list under the user’s state directory. Set `BRANCHWORK_WORKSPACE` to use a different file. On a non-loopback listener, set `BRANCHWORK_WORKSPACE_ROOT` to a folder you intend to expose to the workspace so users can add and discover checkouts there.

The workspace prioritizes a repository you search for while other status checks run. You can filter by interrupted operations, changed files, ahead or behind counts, or unavailability. If this session has already checked a repository, its last status stays visible and is labeled while it refreshes.

## Three things to try

1. Filter the Log by branch. Select a commit, open a changed file, then press Escape to return to the same spot.
2. Switch to Local Changes. Find a file with two separate changes and stage just one hunk.
3. Review the staged changes, enter a commit message and commit. The other hunk should still be in Local Changes. Find your new commit in the Log.

The local server binds to loopback by default. Right-click a commit or branch to inspect or change it. When an operation stops on conflicts, open Local Changes to review the conflicted files, choose or edit a resolution, then continue or abort the Git operation. You can also edit a file in your IDE and stage its resolved contents from Branchwork.

The conflict editor shows the common base, Ours, and Theirs and can compare any two available text versions. For recognized Git conflict blocks, use **Keep Ours**, **Keep Theirs**, or **Keep both** within each block. Regular modify/delete conflicts also support accepting the deletion. Local Changes lets you search and page through conflicted files alongside staged resolutions. Staging a resolution moves focus to a nearby match. If continuing stops on another conflicted commit, Branchwork opens the new list. If Git refuses to stage an edited resolution, reload the conflict review to check the latest Git state and keep your draft.

The Log loads one page at a time. Use **Older** and **Newer** to browse more commits. For regular UTF-8 text diffs, stage or unstage a whole hunk or selected changed lines from the hunk. Commit diffs, Local Changes, and comparison files load patch pages on demand. Use **Go to patch page** to jump ahead. A large hunk can span several pages, and staging that hunk applies all its parts. A commit includes everything already staged, including changes staged before opening Branchwork.

In Local Changes, press **/** to search by filename or path. Use **Staging area** to narrow the list, then use the arrow keys to move between files and **Enter** to open a diff. The desktop app remembers the search, staging area, page, and selected diff for each checkout.

Use **Switch repository** from an open commit diff to return to the diff and its selected lines later. The desktop app saves the view per checkout. The browser keeps each tab’s checkout views separate.

In Local Changes, use **Select files → Export selected**, the **Export patch** button above the file list, or a file’s context menu. The menu offers staged changes, unstaged changes, or the combined changes since the last commit for those paths, then saves the patch. A combined patch applies with `git apply` to a checkout of that commit. When exporting staged and unstaged changes separately, apply the staged patch first. The patch can include new and binary files, and the export leaves staging untouched.

Stash previews and **Show diff with working tree** open a searchable changed-file list. Select a path to load its patch pages. Stash previews distinguish saved untracked files from tracked changes, even if they share a path. In a working-tree comparison, **Refresh files** updates the live file list against the same revision.

Commit details and comparisons show up to 50 changed files per page. Search covers the full file list, including both paths of a detected rename. A rename appears as a single row in commit details and comparisons. In commit details, the diff’s Previous and Next controls follow the filtered file list. Escape returns to the file you were reviewing, even if it is on a different page.

## History filters and context menus

Opening an older commit from a tag, blame, or parent link selects it on its history page. Use **Newer** and **Older** to see surrounding commits, and **Back to located commit** to return to it. Enter a page number to jump within the current branch and history filters. For text searches, **Show in full history** opens the selected result with its neighbors.

Use **Compare commits with current branch** to see which commits are unique to each side. If the selected branch has unique commits, its list opens first. Comparison and tracking reviews remember the page on each side. Open a commit to review its changed files and choose a parent for merge commits. Use **Back to comparison** or **Esc** to return to the same row. **Open in Log** locates that commit in full history.

The merge review labels the receiving checkout **Merge into** and the incoming branch **Merge from**. It shows the relationship between their reviewed tips before you confirm. It identifies a possible fast-forward, branches with unique commits on both sides, an already-merged target, or a pair with no common ancestor in the available history. Git applies the checkout’s merge settings when you confirm.

If Git changes while you’re reviewing history, Branchwork finds the selected commit again in the current history. The desktop app can reopen its diff after switching checkouts even if the commit moved to a different page. A stale page of text search results restarts from the newest matches with the search and filters still applied.

In **Tags**, search by name, sort by release version, and use the page controls or arrow keys to browse. An exact tag is available even when it falls below the current page of partial matches. **Tags at this commit** in the inspector lists all tags that point there, including aliases. Branchwork remembers the tag sort and recently visited pages for each checkout.

Select a branch and combine an author name or email, a repository-relative file or directory, an inclusive UTC commit-date range, and a merge filter. Use **First-parent history** to follow a branch through its own merge commits. Press Apply. The text box searches subjects, author names, hashes, and refs throughout the selected branch or repository history. The other filters still apply.

Right-click a commit or branch, or focus it and press Shift+F10. Compare it with HEAD, select the first of two revisions to compare, copy the hash or name, or create a branch at that point. The commit menu can filter by author. The branch menu can show its history or switch to an existing local branch. When creating a branch, choose whether to switch to it. Switching uses Git’s working-tree safeguards.

Use **Compare files with another branch**, **Branches at this commit**, or **Show branches containing commit** to find a branch by name or full ref. The picker distinguishes local and remote branches and displays 50 at a time. Use Page Up or Page Down to browse, arrow keys to move between results, and Enter to choose.

Use **Browse all files** in Commit details to browse a commit’s files or find a path by typing its name. Search covers the current folder and its subfolders. Each page shows up to 50 results, and **Back to results** restores your place after a file preview. From the preview, you can open the file’s history through the revision you’re viewing.

In **Compare**, choose **Changes since common ancestor** to see the changes introduced on the **To** side since the branches diverged, or **Compare tips**. The comparison opens as a diff tab: F8 steps through its files and you can mark each one reviewed. The stash review can include untracked files when you select that option.

In **Worktrees**, search by branch, path, or commit, or filter for locked or missing checkouts. Use **Find branch** to pick an available local branch for an existing-branch checkout. The panel also supports creating a branch or checking out a detached revision. Removing a linked worktree from Branchwork removes its saved workspace entry.

To fold fixup and squash commits, open **Edit history → Autosquash from this commit** from the oldest original commit you want to include. Review Git’s proposed order and the destination of each fold before applying it. The previous branch tip appears in **History backups**. If Git pauses on a conflict, use the usual resolution and Continue or Abort controls.

For a manual rewrite, open **Edit history → Reorder, fold, drop, or edit messages**. The plan runs from the selected commit through the branch tip. You can also select several commits and choose **Plan history edits** to start from the oldest selected commit. Choose **Edit message** on any row to update its subject and body in the same plan. Use **Include one earlier commit** to extend the range without losing your edits. The planner supports up to 500 linear commits on a clean local branch and checks local remote-tracking refs and tags for publication.

Use **Edit history → Reset to this commit** to choose what Git moves. Soft keeps staging and working files. Mixed keeps working files and requires a clean staging area. Keep updates the checkout and stops if local edits would be overwritten. Hard replaces tracked files after saving existing tracked edits in Stashes. To recover after a hard reset, use the result banner to restore the previous tip and then review and apply the saved edits. Previous tips also remain available under **History backups**.

Use **Select commits** to review up to 50 commits as a series. Branchwork suggests a replay order from commit ancestry when available. You can change that order before cherry-picking, reverting, or exporting. Cherry-pick and revert use the selected checkout and open Local Changes if Git pauses. The exported mailbox preserves commit messages and patches, including binary changes, and can be applied with `git am`. Handle merge commits individually so you can choose a mainline parent for cherry-pick or revert.

Use **Cherry-pick to another branch** from a commit's actions or the commit selection toolbar to copy commits to an inactive local branch. Branchwork replays them in a temporary worktree, then advances the destination only if every commit applies and the reviewed branch tip still matches. Your current branch, index, and working files stay in place. For conflicts, open the destination in its own checkout and use the regular cherry-pick flow.

Use **Clean up merged branches** to find and review local branches already merged into the current checkout. Search by branch name, upstream, or commit subject. You can select up to 25 branches across pages. Branchwork checks the reviewed tips again before deletion, and Git can keep a branch that its upstream has yet to merge.

In **Remotes**, choose a remote and select **Review stale branches** to remove selected local tracking references for branches the server no longer advertises to your account. The review shows which local branches use each ref as their upstream. This action supports a remote with the standard branch-only fetch mapping into its own tracking namespace. Branchwork checks the remote again before applying the review.

Open **Remote actions** on a local branch to fast-forward it from upstream. You can update an inactive branch without switching or changing your files, provided it is free in every worktree. On a remote-tracking branch, **Delete branch on remote** shows the configured push destination and the live tip. The server’s default branch is protected, the live tip must match the tracking ref, and Git rejects the deletion if the branch moves after review. Local branches stay intact.

Use **Switch and update** to fetch the selected local branch’s upstream, switch to the branch, and fast-forward it. If the histories have diverged, Branchwork leaves the current checkout in place. **Switch and pull with rebase** instead replays the selected branch’s local commits. A paused rebase opens Local Changes. Abort restores the selected branch’s original tip and keeps that branch checked out. Branchwork checks for ignored files that a rebase could overwrite.

See [Branchwork actions](ACTIONS.md#reachability-map) for action routes and control placement. The same guide covers the JetBrains menu comparison and remaining gaps. Branchwork uses Git 2.38 or newer for its rebase options.

## Architecture

The browser and Tauri use the same Rust Git backend. Browser requests carry the checkout ID. Tauri calls the backend through the native bridge. The UI remembers navigation per checkout, while Git remains the source of truth for refs, the index, and interrupted operations.

The Log streams Git status into counts for the workspace badges and action checks. Local Changes loads the paths and reads the index tree needed to verify later staging and commit actions. Both views still ask Git to scan the checkout for current changes.

In-app mutations for linked worktrees share a lock keyed by their common Git directory. Separate repositories can run operations independently. Review tokens bind writes to the Git state shown in the confirmation, and Git supplies its own locking for changes made by other processes.

The interactive rebase planner uses Git’s sequencer for both replay and recovery. During a pause, worktree-local refs keep the reviewed message edits available to Git, even during garbage collection. Branchwork clears those refs when its recovery flow finishes.

The recovery banner gets its conflict list from unmerged index entries. A file review checks the operation and the selected path’s Git stages and working contents. Continue, Skip, and Abort check the full staged snapshot during confirmation and again on submit.

History is paged on the backend. A browsing request can keep nearby pages from the same Git walk in a bounded in-memory cache. Recently visited text search pages use a separate bounded cache. Pages are tied to the checkout, filters, and Git refs, so a ref change invalidates the old cursors. When you change a search or leave the Log, Branchwork cancels that view’s Git history walk. A cold jump or deep text search still takes Git time proportional to the history traversed. Comparisons pin revisions to object IDs. The comparison dialog requests up to 50 changed paths at a time and searches both names of a renamed file across the full result. Each server request still runs Git’s diff to get the matches and counts. Comparisons that fit on the first page can filter locally. The Log uses the same streamed file paging and can locate the saved path directly when reopening a commit diff or switching its comparison parent. Changing the filter or leaving a comparison cancels its outstanding changed-file scan through the same read-job mechanism used for history. Commit diffs, working files, stash files, and comparison files stream Git’s output and keep one requested patch page in the response. Each request still scans the selected file’s patch to check its snapshot. Hunk and line staging retain only the reviewed hunk from that scan. Rename detection depends on Git’s diff work.

Branchwork reuses the checkout’s branch catalog across unchanged refreshes and indexes it by commit ID for commit menus. The containing-branches picker loads once each time it opens, then searches and pages the results locally. When many branches have distinct tips, Branchwork checks them with one ancestry walk. In a local fixture with 100,000 commits and 3,001 branches, finding all branches that contain the root commit fell from about 9 seconds to under 1 second. The Log sends a short list of ref labels per commit, while searches still match all its refs.

The tag sidebar counts refs while closed and requests 50 results per page when open. Searches still walk the tag refs and date sorting asks Git to read their dates. Branchwork resolves commit targets for the visible page and the exact match.

Revision browsing reads each tree page from Git using the selected commit ID. Folder, search, and pagination state stay tied to that snapshot. Large recursive searches still traverse the requested tree, and the server returns one page at a time.

Branchwork uses Git’s existing commit graph when available. On a disposable 100,000-commit fixture, writing a commit graph cut an ordinary Git history page from about 560 ms to 65 ms. Scanning the full history for a rare text match still takes a full traversal. Branchwork leaves commit-graph maintenance to Git.
