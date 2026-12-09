# Branchwork and IntelliJ IDEA Git actions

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
- The sample repository has no upstream. Remote actions appear when you run Branchwork on a clone with tracking configured.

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
| Tag in the sidebar or Log | Locate its commit, compare with HEAD, browse the tagged tree, export a patch, branch from it, copy its name. |
| Commit, or pair of revisions | Inspect changes, browse files, cherry-pick, revert, create a branch or tag, edit eligible history. A branch-tip commit also offers actions for the named branches pointing at it. Select the first revision, then open the second revision’s menu to compare. |
| Author in the Log | Show this author’s commits across branches or copy their name. |
| File in a commit | Show the diff, copy its repository-relative path, see the history of the file or its containing directory. |
| Unstaged or staged file | Show its diff and history. Stage the whole unstaged file, or unstage the staged file while keeping its working copy. |
| Hunk in a diff | Copy the hunk. In Local Changes, stage or unstage just the chosen hunk. Read-only comparisons offer inspection and copying. |
| Stash entry | Inspect saved changes, apply and keep, apply and remove on success, drop, or copy its object ID. |

## Additional review and bulk actions

- Text diffs support line blame and history, and a regular worktree file can stage or unstage selected changes in one hunk.
- The conflict editor compares Git’s three versions and can take either side or both per recognized conflict block. Regular modify/delete conflicts have an explicit deletion action.
- The Remotes panel lists URLs, starts fetches, configures upstreams, and reviews stale local tracking refs before removal.
- A local branch’s Remote actions can switch to it and fast-forward from upstream, or switch and replay its local commits with rebase.
- The Worktrees panel can open a checkout, add a linked worktree, or remove an eligible clean worktree.
- **Clean up merged branches** lists merged local branches, skips branches checked out in worktrees, and reports each selected deletion.
- A multi-file selection can stage, unstage, or export selected changes. Export staged and unstaged parts separately, or combine selected paths into one patch against the last commit.
- A commit selection can export an ordered mailbox series for `git am`, including binary changes.
