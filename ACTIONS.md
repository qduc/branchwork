# Branchwork actions

## Reachability map

Count actions from the surface where the relevant checkout, branch, file, or commit is already visible. **Direct** means one click opens the action or performs it. **Menu** means opening an action menu or disclosure and choosing an item. **Selection** means choosing objects before acting. Entering a name, choosing a destination, and confirming a review are separate steps. On narrow screens, opening the navigation pane adds a step for branches and repository tools.

The placement priorities below are based on the workflow. Branchwork has no usage measurements here. To validate frequency, count how many working sessions contain each action and how often it repeats within those sessions. Measure reachability separately by recording the route taken, including menu opens, mistaken clicks, and whether the user found the action unaided. Evaluate recovery in a separate scenario since it is urgent only when Git stops.

| Action | Current route | When to surface it |
| --- | --- | --- |
| Open a checkout or switch views | Open the repository from Workspace. **Log** and **Local Changes** stay above the checkout. | Daily navigation |
| Switch local branch | Direct via the checked-out branch in the header or status bar. Alt+P returns to the previous branch. Search and choose a destination in the switcher popover. | Daily navigation |
| Recover a branch switch blocked by local edits | Use **Review Local Changes** from the switcher, or **Stash changes** (+) in the sidebar's Stashes section. **Retry switch** remembers the destination in Local Changes and offers a fresh review if the branch moved. | When Git would overwrite local edits |
| Create a branch from HEAD | Direct via **New branch** (+) beside the checkout. A popover under the button asks for the name, shows the starting commit and offers switching after creation. | Daily branch work, once HEAD exists |
| Find or inspect a commit | Direct via commit search or a Log row. Open a changed file from the selected commit. | Daily review |
| Open a file diff | **Diff** opens the focused or first commit file, or expands the local patch. F8 and Shift+F8 traverse commit files. Use the file menu to pin a commit diff. | While reviewing |
| Find or customize commands | **Find action** (Ctrl/⌘+Shift+P) includes hidden actions. Right-click the daily toolbar to customize. **Workspace layout** provides presets and named layouts per checkout. Find action, layout, toolbar settings and shortcut assignment open as popovers beside their button. Use a command’s context menu to assign its shortcut. | In a checkout |
| Stage or unstage one file | Direct from the file row or the open file diff in Local Changes. Space toggles the focused file. Drag between groups or use **Undo staging** for eligible whole files. | Daily staging |
| Stage or unstage a hunk or selected lines | Direct hunk action in the diff. For lines, select the lines first, then use the hunk action. | When the diff is open |
| Stage or unstage a group | Direct from **Stage all** or **Unstage all** above the relevant group. A filter changes the button to **matching** and shows the count. Tree view also offers the action per folder. | When files are shown |
| Commit or review staged files | **Commit** focuses the composer. **Review staged** opens the staged diff. **Commit staged** requires a message. The result offers **View commit** and **Push…**. | Daily staging |
| Review partially staged files | **Review partially staged** in the composer shows only files with both kinds of changes. Each file row labels the other staging area, and the diff header opens the counterpart. | When a file has staged and unstaged changes |
| Edit the last commit | Turn on **Amend** in the composer. The field shows the latest commit’s message while your draft stays saved; choose whether to include staged files, then **Amend commit** or **Save message**. | When HEAD exists and Git is idle |
| Review ahead or behind commits | **Outgoing commits** and **Incoming commits** in the activity rail or Find action open as checkout views. Counts use local tracking data. | When the branch has commits to review |
| Fetch, update, push, or publish | **Pull** and **Push** open separate reviews. Click the status bar fetch time to fetch or use the interval menu for automatic fetch. Use **Sync** for advanced choices. Push review offers fetch and pull when behind. Use **Remotes** to set up an upstream. | On the current branch |
| Configure or recover upstream | Direct via the Workspace tracking status. Remotes opens at setup for the current branch. Fetch and upstream selection remain in the same dialog. | When tracking is missing or unavailable |
| Recover from Detached HEAD | Direct from the **Detached HEAD** banner below the header via **Create branch here…** or **Switch branch…**. | Whenever HEAD is detached and Git is idle |
| Stash local changes or inspect saved stashes | The sidebar’s **Stashes** section lists each stash; click one to preview it, right-click to apply or drop, or use **Stash changes** (+). Each write keeps its review. | When there is work to set aside or a stash to revisit |
| Resolve and continue a stopped operation | **Review recovery** in the operation banner opens the Recovery view. It lists the conflicted files with **Resolve…**, runs **Continue** directly once they are resolved, and confirms **Skip commit…** and **Abort…**. | Immediately when Git stops |
| Compare branches, merge, or rebase | **Compare** asks for two revisions in a popover and opens the comparison as a diff tab with its file list; **Compare with HEAD** on a branch, tag or commit opens the tab directly. **Merge** opens the incoming branch chooser. The branch menu targets that branch for compare, merge or rebase. | On the branch involved |
| Cherry-pick, revert, or reset | From the selected commit’s actions: right-click the Log row or use **Commit actions** (…) in the inspector; both open the same menu. Use the commit selection toolbar for supported series actions. Reset mode is chosen in its review. | On the selected commit or series |
| Discard unstaged edits or delete untracked files | Click **Discard…** (tracked) or **Delete…** (untracked) in the unstaged diff header, **Discard hunk…** on a text hunk, **File actions**, or **Select files → Discard unstaged… / Delete untracked…**. Review every affected path and restore target before confirming. | 1 click on the open file, hunk, or selected scope |
| Manage worktrees, remotes, or history backups | Each is a checkout view in the activity rail, also reachable from **Find action**. The status bar’s tracking state opens Remotes. Removing a worktree confirms in place. | When managing or recovering a checkout |

## Placement of view and selection controls

| Control | Where it belongs in Branchwork |
| --- | --- |
| Compact, Standard, Relaxed | **Spacing** sits beside the saved-repository filters in Workspace and in the checkout view header. Both views share the preference. |
| List or Tree | **View** above the Local Changes file groups. The commit inspector has **Choose folder…** alongside search, with direct links to parent folders above the scoped file list. |
| Collapse or expand | Local Changes group headings fold staging areas. In Tree view, folder rows fold individually and **Expand folders** or **Collapse folders** acts across the folders in scope. File search keeps matching paths visible. |
| Select all or select a page | **Select files** reveals scope-specific buttons in each staging-area heading. **Cmd+A** or **Ctrl+A** from a file row enters selection directly. Search and filters define matches. When a group has more than 200 matches, the action selects the current page. |
| Clear or narrow a selection | **Clear selection** sits by the batch actions. After filtering, the toolbar reports any selected files outside the filter and offers **Deselect hidden**. |
| Select commits on a Log page | **Select commits** reveals **Select page**, **Clear selection**, and the count selected outside the current page. Use **Deselect off-page** to keep only the selected commits on the current page. **Cmd+A** or **Ctrl+A** from a Log row selects the page if it fits. In selection mode, **Shift-click** or **Shift+Enter** adds a range from your last individually selected row on that page, up to 50 commits total. |
| Apply to selected items | **Stage selected**, **Unstage selected**, and **Export selected patch** sit near the selection count. A file present on both sides can be selected independently in each area. |

## Branchwork and IntelliJ IDEA Git actions

This comparison covers the Git Log commit menu and the branches popup/tree in IntelliJ IDEA. The IDE builds different menus for HEAD, other local branches, remotes, tags, multiple selections and repository state. Plugins may add further actions.

| Workflow | Branchwork prototype |
| --- | --- |
| Inspect a commit | Copy a revision, compare with HEAD or another branch, diff tracked files against the working tree, search or browse files at the revision, download a first-parent Git patch, search branches pointing at or containing the commit, and jump to visible parents or children. Text blob previews support UTF-8 up to 1 MiB. |
| Apply commits | Create a branch or lightweight tag, check out a detached revision, or cherry-pick or revert a commit. The commit selection toolbar also supports reviewing, ordering, and applying a series. Cherry-pick one commit or a series to an inactive local branch while keeping the current checkout. For a merge commit, act on it individually in the destination checkout and choose its mainline parent. |
| Edit HEAD | Change the message, undo the commit into local changes, or review a soft, mixed, keep, or hard reset. Moving the tip creates a history backup, and hard reset saves existing tracked edits in a stash. |
| Edit a local series | Reword an older commit, drop a commit, squash a linear range through HEAD, or review and apply autosquash. The interactive rebase planner can reorder, drop, squash, or fix up individual commits. Publication checks use local remote-tracking refs and tags. Rewrite reviews support up to 500 commits and save the previous tip under refs/branchwork/backups/. |
| Work with branches | Filter history, compare tips or changes since a common ancestor, compare branch-only commit lists, compare with the working tree, create, switch, rename, delete a merged local branch, merge into current, or rebase current onto selected. |
| Remote tracking | Check out a tracking branch, fetch one remote branch, fast-forward a local tracking branch, or push to an upstream. Clone, configure remotes, set an upstream, pull with rebase, and review a branch for deletion on the server. A branch checked out in a different worktree must be updated there. |
| Conflicts | Review the conflict sides, stage a resolution, and continue, skip, or abort supported Git operations. The conflict panel also shows the repository path. |

## Differences to consider when testing

- The desktop IDE also offers the merge reset mode, more multi-selection actions, and operations on arbitrary selected commits pushed to remotes.
- Compare two revisions by marking the first in its context menu. Patch export uses the selected commit's first-parent delta and includes binary patches.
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
| Repository name | Show all history or local changes, refresh, copy repository path, stash changes with an option to include untracked files. |
| Local or remote-tracking branch in the sidebar | View history, compare commits or files with the current checkout, create a branch at the tip. Local branches also have switch, rename, merge, rebase and merged-branch deletion. Tracking adds checkout, stale-branch review, update or push according to the selected ref. |
| Branch badge | Use the same branch actions as in the sidebar, subject to the checkout and tracking state. |
| Tag in the sidebar or Log | The sidebar’s **Tags** section lists the newest ten, with **All N tags…** for search and sorting. Locate its commit, compare with HEAD, browse the tagged tree, export a patch, branch from it, copy its name. |
| Commit, or pair of revisions | Inspect changes, browse files, cherry-pick, revert, create a branch or tag, edit eligible history. A branch-tip commit also offers actions for the named branches pointing at it. Select the first revision, then open the second revision’s menu to compare. |
| Author in the Log | Show this author’s commits across branches or copy their name. |
| File in a commit | Show the diff, copy its repository-relative path, see the history of the file or its containing directory. |
| Unstaged or staged file | Show its diff and history. Stage the whole unstaged file, or unstage the staged file while keeping its working copy. |
| Hunk in a diff | Copy the hunk. In Local Changes, stage or unstage just the chosen hunk. Read-only comparisons offer inspection and copying. |
| Stash entry | Inspect saved changes, apply and keep, apply and remove on success, drop, or copy its object ID. |

## Additional review and bulk actions

- Browse tree, line inspection and stash previews open as tabs beside diff tabs. In Local Changes, **Expand diff** (or F4, or a double-click) maximizes the diff in place; Escape restores it.
- Text diffs support line blame and history, and a regular worktree file can stage or unstage selected changes in one hunk.
- In Local Changes, turn on **Amend** to edit the latest local commit and save its previous tip as a backup. Clear **Include staged files** to edit only the message and keep the staged files for the next commit. Turning Amend off restores your draft.
- The conflict editor opens as a tab beside diff tabs. It compares Git’s three versions and can take either side or both per recognized conflict block. Regular modify/delete conflicts have an explicit deletion action.
- The Remotes view lists URLs, starts fetches, configures upstreams, and reviews stale local tracking refs before removal.
- **Publish branch…** creates the checked-out branch on the selected remote and configures upstream tracking. If the branch already exists, **Review existing upstream…** carries the branch and remote into Remotes, where you can fetch and confirm tracking. Publishing requires a single push destination and a standard branch fetch mapping.
- A local branch’s Remote actions can switch to it and fast-forward from upstream, or switch and replay its local commits with rebase.
- The Worktrees view can open a checkout, add a linked worktree, or remove an eligible clean worktree.
- **Clean up merged branches** lists merged local branches, skips branches checked out in worktrees, and reports each selected deletion.
- A multi-file selection can stage, unstage, or export selected changes. **Export selected** opens a menu: export the staged or unstaged parts separately, or combine the selected paths into one patch since the last commit. The save step follows directly.
- A commit selection can export an ordered mailbox series for `git am`, including binary changes.
