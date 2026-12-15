# Branchwork actions

## Reachability map

Count actions from the surface where the relevant checkout, branch, file, or commit is already visible. **Direct** means one click opens the action or performs it. **Menu** means opening an action menu or disclosure and choosing an item. **Selection** means choosing objects before acting. Entering a name, choosing a destination, and confirming a review are separate steps. On narrow screens, opening the navigation pane adds a step for branches and repository tools.

The placement priorities below are based on the workflow. Branchwork has no usage measurements here. To validate frequency, count how many working sessions contain each action and how often it repeats within those sessions. Measure reachability separately by recording the route taken, including menu opens, mistaken clicks, and whether the user found the action unaided. Evaluate recovery in a separate scenario since it is urgent only when Git stops.

| Action | Current route | When to surface it |
| --- | --- | --- |
| Try a practice commit | In an empty workspace, choose **Try a sample…**. Enter a new folder or use **Choose parent…** on desktop, then **Create sample**. Stage one hunk of `README.md`. | First run |
| Clone a repository | Choose **Clone repository…** on first run or expand **Clone a repository** in Repository tools. Enter a source and new checkout path. On desktop, **Choose parent…** keeps a typed name or suggests one from a simple source path. Choose **Clone repository**, then **Open**. | First run or a new checkout |
| Open a checkout or switch views | Choose a repository in Workspace or use Ctrl/⌘+O on desktop. On Linux, open **File** in the header with a click, Alt+F or F10. Ctrl/⌘+K switches between saved checkouts, including one just opened. **Log** and **Local Changes** stay above the checkout. Alt+← and Alt+→ retrace visits, including reviews. | Daily navigation |
| Switch local branch | Direct via the checked-out branch in the header or status bar. Alt+P returns to the previous branch. Search and choose a destination in the switcher popover. | Daily navigation |
| Recover a branch switch blocked by local edits | Choose **Review Local Changes** in the switcher. Use **Stash changes…** beside the destination or commit the edits, then **Retry switch**. If the tip moved, **Review branches…** shows its new ID. | When Git would overwrite local edits |
| Create a branch from HEAD | Direct via **New branch** (+) beside the checkout. A popover under the button asks for the name, shows the starting commit and offers switching after creation. | Daily branch work, once HEAD exists |
| Filter the Log | Choose **Toggle history filters** beside the branch list. **Apply** updates the Log. **Cancel** or Esc keeps the current filters and returns focus to the button. | While reviewing history |
| Find or inspect a commit | Direct via commit search or a Log row. Open a changed file from the selected commit. | Daily review |
| Open a file diff | **Diff** opens the selected or first commit file, or expands the local patch. F7 steps through changes. F8 steps through files in commit, comparison and stash reviews. Hold Shift to reverse direction. Ctrl/⌘+F searches the patch. These shortcuts work from the active review tab. Pin a commit diff from its file menu or with Ctrl/⌘+Enter in the editor. | While reviewing |
| Find or customize commands | **Find action** (Ctrl/⌘+Shift+P) includes hidden actions. Right-click a command to assign a shortcut. Press **?** outside text fields to search shortcuts. Right-click the daily toolbar to customize. **Workspace layout** provides presets and named layouts per checkout. | In a checkout |
| Stage or unstage one file | Direct from the file row or the open file diff in Local Changes. Space toggles the focused file. Drag between groups or use **Undo staging** for eligible whole files. | Daily staging |
| Stage or unstage a hunk or selected lines | Direct hunk action in the diff. F7 continues from the neighboring change after a whole-hunk action. For lines, select the lines first, then use the hunk action. | When the diff is open |
| Stage or unstage a group | Use the plus or minus button on a group heading. Filtering or folding folders limits the action to the files shown. | When files are shown |
| Commit or review staged files | **Commit** focuses the composer. **Review staged** opens the staged diff. When staged files are hidden, **Review all staged** reveals them and the commit button shows the total. If Git needs an author, the composer shows how to set one locally and keeps the message for retry. The result offers **View commit** and **Push…**. | Daily staging |
| Review partially staged files | **Review partially staged** in the composer shows only files with both kinds of changes. **Show staged** and **Show unstaged** switch sides in the diff header, including in expanded mode. The unstaged side is read-only during staged review. | When a file has staged and unstaged changes |
| Edit the last commit | Turn on **Amend** in the composer to load the current tip’s message. Choose whether to include staged files, then **Amend commit** or **Save message**. Turning it off restores the ordinary draft. | When HEAD exists and Git is idle |
| Review ahead or behind commits | **Outgoing commits** and **Incoming commits** in the activity rail or Find action open as checkout views. Counts use local tracking data. | When the branch has commits to review |
| Fetch, update, push, or publish | **Pull** and **Push** open separate reviews. If Push detects a new remote tip, choose **Fetch & review changes**, then **Review pull…** when behind. If the destination changed, choose **Review again**. Click the status bar fetch time to fetch or use the interval menu for automatic fetch. Use **Sync** for advanced choices and **Remotes** to set up an upstream. | On the current branch |
| Configure or recover upstream | The status bar’s tracking state opens **Remotes**. Choose a remote, fetch and set the local branch’s upstream in that view. | When tracking is missing or unavailable |
| Recover from Detached HEAD | Use **Create branch** in the **Detached HEAD** banner to keep work on a branch. Use the branch name in the header to switch. | Whenever HEAD is detached and Git is idle |
| Stash local changes or inspect saved stashes | Use **Review stashes…** in a clean Local Changes view or open **Stashes** in the sidebar. Click a stash to preview it, right-click to apply or drop, or use **Stash changes** (+). Each write keeps its review. | When there is work to set aside or a stash to revisit |
| Resolve and continue a stopped operation | **Review recovery** opens the list of conflicted files. Choose **Resolve…** or **Resume draft…**. After the last resolution use **Commit merge** for a merge or **Continue** for a replay. **Skip commit…** and **Abort…** require confirmation. | Immediately when Git stops |
| Compare branches, merge, or rebase | **Compare** accepts two revisions. Swap sides, compare tips, see changes since the common ancestor, or choose **Compare commits** to review each side independently. **Merge** opens the incoming branch chooser. Choose the fast-forward policy for this merge and optionally **Stop before committing** to review the staged result in **Finish merge**. A branch menu targets that branch for compare, merge or rebase. | On the branch involved |
| Act on a branch at a commit | Right-click a Log row, press Shift+F10 or open **Commit actions**. For a shared tip, hover over **Branches (N)**, click it or press Right Arrow, then choose the branch name. A single branch appears directly. Choose checkout or merge under the branch name. **Branch actions** offers copy and rebase, plus rename, Push, upstream settings and merged-branch deletion for local branches. | Each branch pointing to the exact commit |
| Cherry-pick, revert, or reset | Right-click a Log row or open **Commit actions** (…) in the inspector. Each opens the commit menu. Choose the reset mode in its review. Use **Batch actions** for a series. | On the selected commit or series |
| Discard unstaged edits or delete untracked files | Use the unstaged diff header, **Discard hunk…** on a text hunk, a file’s context menu or **Select files** followed by **Discard selected…** or **Delete selected…**. Review every affected path before confirming. | 1 click on the open file, hunk, or selected scope |
| Manage worktrees, remotes, or history backups | Each is a checkout view in the activity rail, also reachable from **Find action**. The status bar’s tracking state opens Remotes. Removing a worktree confirms in place. | When managing or recovering a checkout |

## Placement of view and selection controls

| Control | Where it belongs in Branchwork |
| --- | --- |
| Clear a list filter | With focus in a nonempty search field in the Log, Local Changes, Stashes, Worktrees or History backups, Esc clears the text and keeps focus there. A second press can leave the Stash editor. |
| Compact, Standard, Relaxed | **Spacing** sits beside the saved-repository filters in Workspace and in the checkout view header. Both views share the preference. |
| List or Tree | Toggle **Tree view** above the Local Changes file groups. To narrow a commit’s changed files, use **Filter by folder**, enter a path and choose **Apply**.
| Collapse or expand | Local Changes group headings fold staging areas. In Tree view, folder rows fold individually. File search reveals matching paths.
| Select files in a group | **Select files** reveals **Select shown** in each staging group. Ctrl/⌘+A from a file row enters selection directly. Search and folded folders limit the selection.
| Clear or narrow a selection | Use **Clear selection** above the groups. **Deselect hidden** keeps only visible checked files. Group actions exclude hidden files.
| Select commits on a Log page | Start with **Select commits** or Ctrl/⌘+Space. While selecting commits, **Space** toggles one row. Shift+click or Shift+Enter adds a range on the page. **Select page** or Ctrl/⌘+A adds a page if it fits. The limit is 50. The count includes hidden commits, which remain in the series until you choose **Deselect hidden** or clear the selection.
| Apply to selected items | **Stage selected**, **Unstage selected** and **Export selected** act within their file group. A partially staged file can be checked independently on each side. For commits use **Batch actions** and review the order before applying.

## Branchwork and IntelliJ IDEA Git actions

This comparison covers the Git Log commit menu and the branches popup/tree in IntelliJ IDEA. The IDE builds different menus for HEAD, other local branches, remotes, tags, multiple selections and repository state. Plugins may add further actions.

| Workflow | Branchwork |
| --- | --- |
| Inspect a commit | Copy the commit ID, filter by author, compare with HEAD or a selected revision, compare tracked files with the working tree, browse the tree, or export a first-parent patch.
| Apply commits | Create a branch or lightweight tag, check out a detached revision, or cherry-pick or revert a commit. The commit selection toolbar also supports reviewing, ordering, and applying a series. Cherry-pick one commit or a series to an inactive local branch while keeping the current checkout. For a merge commit, act on it individually in the destination checkout and choose its mainline parent. |
| Edit HEAD | Change the message, use **More history actions → Undo latest commit…** on HEAD to recover changes unstaged or keep them staged for review, or review a soft, mixed, keep, or hard reset. Moving the tip creates a history backup, and hard reset saves existing tracked edits in a stash. |
| Edit a local series | Reword an older commit, drop a commit, squash a linear range through HEAD, or review and apply autosquash. The interactive rebase planner can reorder, drop, squash, or fix up individual commits. Publication checks use local remote-tracking refs and tags. Rewrite reviews support up to 500 commits and save the previous tip under refs/branchwork/backups/. |
| Work with branches | Filter history, compare tips or changes since a common ancestor, compare branch-only commit lists, compare with the working tree, create, switch, rename, delete a merged local branch, merge into current, or rebase current onto selected. |
| Remote tracking | Configure remotes, fetch, set an upstream, publish, pull, push and review stale local tracking refs before removing them. Open the relevant worktree to update its checked-out branch.
| Conflicts | Compare versions, stage a resolution, then continue the operation. Confirm before skipping a commit or aborting.

## Differences to consider when testing

- The desktop IDE also offers the merge reset mode, more multi-selection actions, and operations on arbitrary selected commits pushed to remotes.
- Select one commit, then open the other’s menu and choose **Compare with selected** or **Compare with HEAD**. Patch export uses the selected commit's first-parent delta and includes binary patches.
- The sample repository has no upstream. Add a remote to publish the checked-out branch or set an upstream to a fetched branch.

## Official references

- https://www.jetbrains.com/help/idea/manage-branches.html
- https://www.jetbrains.com/help/idea/investigate-changes.html
- https://www.jetbrains.com/help/idea/undo-changes.html
- https://github.com/JetBrains/intellij-community/blob/master/plugins/git4idea/backend/resources/intellij.vcs.git.backend.xml
- https://github.com/JetBrains/intellij-community/blob/master/platform/vcs-log/impl/resources/intellij.platform.vcs.log.impl.xml

## What can I right-click?

| Object under the pointer | Available actions |
| --- | --- |
| Repository name in the header | Switch repository, open Log or Local Changes, refresh, copy the path, reveal the folder on desktop or stash changes. |
| Repository in Workspace | Open the checkout or Local Changes, copy its path, reveal it on desktop or forget the saved entry. An unavailable checkout has a separate **Retry** button. |
| Branch section in the sidebar | Configure branch display or toggle grouping by slash. |
| Local or remote-tracking branch | Compare with HEAD or the working tree, favorite, copy the name, create a branch, merge into current or rebase current onto the target. Local branches also offer checkout, rename and merged-branch deletion. A regular click filters the Log. |
| Current branch in the header | Switch, copy the commit ID or use applicable branch actions. |
| Tag in the sidebar or Tags list | Open the tagged commit, browse its tree, compare, export the first-parent patch, copy the tag name or branch from the tag. Actions needing a commit explain when one is unavailable. |
| Commit in the Log | Compare, browse, filter by author, copy the ID, export, create a branch or tag, check out, cherry-pick, revert, edit history or reset. The current tip offers **Undo latest commit…**. |
| Log column heading | Show, hide or move supported columns. |
| File in a commit | Show its diff, open it pinned, filter the Log by path or copy the path. |
| Local file, group or folder | Show or expand the diff, copy paths, export, stage or unstage. Unstaged files offer discard or deletion as appropriate. A conflicted path offers resolution. A group or folder targets every matching file inside it, including folded descendants. |
| Editor tab | Close the tab. Delete also closes the focused tab, including either Delete key on macOS. A diff tab also offers pinning and closing other diff tabs or the ones to the right. Commit diff tabs can export the first-parent patch. |
| Stash entry | Preview, apply and keep, apply and remove on success, drop, or copy its object ID. |

## Additional review and bulk actions

- Browse tree, line inspection and stash previews open as tabs beside diff tabs. In Local Changes, **Expand diff** (or F4, or a double-click) maximizes the diff in place. Escape restores it.
- Text diffs support line blame and history, and a regular worktree file can stage or unstage selected changes in one hunk. In **Browse tree**, click a line or select a range in a file and choose **Inspect lines** for blame. Adjust the range or choose **Show line history** in the inspection tab.
- In Local Changes, turn on **Amend** to edit the latest local commit and save its previous tip as a backup. Clear **Include staged files** to edit only the message and keep the staged files for the next commit. Turning Amend off restores your draft.
- The conflict editor opens as a tab beside diff tabs. It compares the available versions and can take either side or both per recognized conflict block. **Stage deletion** explicitly records a missing file. Replacing a draft with a whole file requires confirmation.
- **Squash through HEAD…** on a Log row shows the entire range in order, including commits outside the current filter.
- The Remotes view lists URLs, starts fetches, configures upstreams, and reviews stale local tracking refs before removal. Only checked refs visible in the current results are removed. If the remote changes, **Check remote again** starts a fresh review.
- **Publish branch…** creates the checked-out branch on the selected remote and configures upstream tracking. If the branch already exists, **Review existing upstream…** carries the branch and remote into Remotes, where you can fetch and confirm tracking. Publishing requires a single push destination and a standard branch fetch mapping.
- **History backups** lets you search by subject or commit ID, inspect a backup and choose **Reset to this backup…**. The current tip is marked.
- The Worktrees view can open a checkout, add a linked worktree, or remove an eligible clean worktree.
- **Clean up merged branches** in the sidebar or **Find action** lists merged local branches and skips branches checked out in worktrees. Checks carry across searches. **Deselect hidden** limits the selection to visible rows. **Review deletion** lists every selected branch before confirmation.
- **Export selected** acts on the visible checked files in its group. If a file has edits on both sides of the index, **Export staged + unstaged patch…** combines the changes since the last commit. Staged reviews offer only **Export staged patch…**. The save step follows directly.
- A commit selection can export an ordered mailbox series for `git am`, including binary changes.
