# Branchwork and IntelliJ IDEA Git actions

This comparison covers the Git Log commit menu and the branches popup/tree in IntelliJ IDEA. The IDE builds different menus for HEAD, other local branches, remotes, tags, multiple selections and repository state. Plugins may add further actions.

| Workflow | Branchwork prototype |
| --- | --- |
| Inspect a commit | Copy revision, compare with HEAD or another revision, diff tracked files against the working tree, browse a revision, download a first-parent Git patch, list containing branches and jump to visible parents/children. Text blob previews support UTF-8 up to 1 MiB. |
| Apply a commit | Create branch or lightweight tag, check out a detached revision, cherry-pick, or revert. For a merge commit, choose its mainline parent. |
| Edit HEAD | Change the message, undo the commit into local changes, or move the current branch using a soft or mixed reset. |
| Edit a local series | Reword an older commit, drop a commit, or squash a linear range through HEAD. Publication checks use local remote-tracking refs and tags. The rewrite dialog supports up to 500 commits and saves the previous tip under refs/branchwork/backups/. Create a fixup! or squash! commit from staged changes for later autosquash. |
| Work with branches | Filter history, compare committed file contents, compare branch-only commit lists, compare with the working tree, create, switch, rename, delete a merged local branch, merge into current, or rebase current onto selected. |
| Remote tracking | Check out a remote-tracking branch under a new local name, fast-forward the current tracking branch, or push normally to an existing upstream. A configured remote and suitable credentials are required. |
| Conflicts | Finish conflict resolution in your IDE. Branchwork shows the repository path and refreshes when its window regains focus. |

## Differences to consider when testing

- The desktop IDE also has an interactive rebase editor, worktree creation, a three-way conflict editor, additional reset modes, more multi-selection actions and operations on arbitrary selected commits pushed to remotes.
- Remote configuration, changing upstreams, deleting remote branches, pull with rebase, updating noncurrent branches, and compound checkout/update or checkout/rebase commands are outside this build.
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
| Repository name | Show all history or local changes, refresh, copy repository path, stash tracked edits. |
| Local or remote-tracking branch in the sidebar | View history, compare commits or files with the current checkout, create a branch at the tip. Local branches also have switch, rename, merge, rebase and merged-branch deletion. Tracking adds checkout, update or push according to the selected ref. |
| Branch badge | Filter history to that branch, compare history or tracked files, copy branch name. |
| Tag in the sidebar or Log | Locate its commit, compare with HEAD, browse the tagged tree, export a patch, branch from it, copy its name. |
| Commit, or pair of revisions | Inspect changes, browse files, cherry-pick, revert, create a branch or tag, edit eligible history. Select the first revision, then open the second revision’s menu to compare. |
| Author in the Log | Show this author’s commits across branches or copy their name. |
| File in a commit | Show the diff, copy its repository-relative path, see the history of the file or its containing directory. |
| Unstaged or staged file | Show its diff and history. Stage the whole unstaged file, or unstage the staged file while keeping its working copy. |
| Hunk in a diff | Copy the hunk. In Local Changes, stage or unstage just the chosen hunk. Read-only comparisons offer inspection and copying. |
| Stash entry | Inspect saved changes, apply while keeping the entry, or copy its object ID. |

## Other objects worth supporting

- A selected range of lines could offer stage or unstage just those lines, plus blame and line history.
- A named remote could offer fetch, inspect its URL, and show tracking relationships.
- A worktree could open its checkout and show its branch and dirty state.
- A multi-file selection could stage, unstage, or export the selected files together.
