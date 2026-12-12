# Branchwork’s Git interface

The reference for this redesign is the Git integration in JetBrains’ open-source IntelliJ Platform. The links below point to the upstream implementation. Branchwork uses its own Svelte components, Git service and icons.

## Browse a branch without moving HEAD

The [branches dashboard](https://github.com/JetBrains/intellij-community/blob/master/plugins/git4idea/backend/src/ui/branch/dashboard/BranchesDashboardTreeComponent.kt) exposes a searchable tree and distinguishes filtering from navigating. Branchwork uses filtering as the sidebar default. The top bar always shows the checkout and opens the branch picker. A developer investigating another branch can inspect commits and return to Local Changes without a checkout or a stash.

The [log frame](https://github.com/JetBrains/intellij-community/blob/master/platform/vcs-log/impl/src/com/intellij/vcs/log/ui/frame/MainFrame.java) nests two splitters. The table occupies 70% of the horizontal split, and the changed files occupy 70% of the vertical split above commit details. Branchwork starts with the same proportions and remembers manual sizes. A wrapping subject stays in the lower pane so the first file remains a stable target. Narrow log panes drop the date and hash columns first. The details pane keeps both.

## Read the graph and move through files

JetBrains’ [graph table](https://github.com/JetBrains/intellij-community/blob/master/platform/vcs-log/impl/src/com/intellij/vcs/log/ui/table/VcsLogGraphTable.java) restores selection after data changes, distinguishes active and inactive selection, and gets row height from the graph renderer. Branchwork keeps the selected commit by ID when possible. Its workspace density choices use 22, 26 and 32 pixel rows. The graph calculates all paths and node centers from those same heights.

The [dark theme](https://github.com/JetBrains/intellij-community/blob/master/platform/platform-resources/src/themes/expUI/expUI_dark.theme.json) and [light theme](https://github.com/JetBrains/intellij-community/blob/master/platform/platform-resources/src/themes/expUI/expUI_light.theme.json) assign separate roles to surfaces, focus, HEAD, local branches, remote branches and tags. Branchwork uses small markers and text for references. Selection covers the row. Focus moves from log to files to diff and back, so a keyboard user can open several files without starting over.

## Review and commit

The [staging panel](https://github.com/JetBrains/intellij-community/blob/master/plugins/git4idea/backend/src/index/ui/GitStagePanel.kt) places a toolbar and tree above the commit controls, with an adjacent or editor-based diff preview. The [staging tree](https://github.com/JetBrains/intellij-community/blob/master/plugins/git4idea/backend/src/index/ui/GitStageTree.kt) associates actions with files. Branchwork gives the whole left pane to staging by default. File selection previews the patch. Plus and minus controls change the index. A partially staged file can appear in both groups, each with its own comparison.

The [two-sided viewer](https://github.com/JetBrains/intellij-community/blob/master/platform/diff-impl/src/com/intellij/diff/tools/simple/SimpleDiffViewer.java) coordinates scrolling, gutters and movement between differences. Branchwork uses one scrolling surface with paired rows for the two sides. F7 and Shift+F7 follow the [default keymap](https://github.com/JetBrains/intellij-community/blob/master/platform/platform-resources/src/keymaps/%24default.xml). Navigation stops at each changed block, including multiple blocks in one patch hunk. Staging a hunk still operates on the Git hunk.

## Acceptance checks for future UI changes

- Select a feature branch in the sidebar. The log changes while the checkout, draft and index stay intact.
- Select several commits with different subject lengths. Check the first file position, then use →, Enter, Esc and ← to return to the original row.
- Switch between the Log and Local Changes tabs. Check that the selected file, draft and history filters survive.
- Stage a hunk, inspect the index, and commit in a disposable checkout. Verify remaining edits with Git.
- Check both themes at narrow and wide widths. Resize the inspector and change row density. Graph edges should meet across every row boundary.
