# Dialog design: proposal

Status: **accepted (2026-12-13), partly implemented.** The durable rules are in [DESIGN.md](../DESIGN.md#dialogs). This document keeps the research, the audit and the migration order. [Progress](#progress) lists what has moved and what is still open.

## The problem

People say Branchwork dialogs look dense, and it's hard to know where to look first. Opening Merge, Push, Remotes and Compare against a demo repository shows the same causes each time:

| Observation | Where |
| --- | --- |
| The title is 13px/650. That is body size, so the title reads as bold body text. All dialog text falls between 12px and 13px. | `h2` in `ui/src/app.css` |
| Review dialogs stack 3–4 sentences of equal weight. In Merge, the blocker ("Commit or stash…"), the outcome ("Both sides have unique commits…") and two ref lines all look alike. | `GitOperationModal`, `NetworkActionModal` |
| Footers have 3–5 buttons. Every one except the primary uses the same outlined style. When the primary is unavailable it renders as a faded blue button. That makes the one button that should lead the eye the weakest thing in the footer. | Merge, Push |
| When the dialog is blocked, the action that clears the block ("Review Local Changes", "Remotes") looks the same as Cancel. | Merge, Push |
| One dialog holds two tasks, each with its own in-body commit button, plus footer buttons. | `RemoteSettingsModal`, `BranchDivergenceModal` |
| `primary`/`secondary` button variants show *which list is selected* instead of *which action is the main one*. | `BranchDivergenceModal` |
| Groups are separated by rules: header rule, footer rule, bordered panels and bordered inputs. Whitespace is not used. | `.modal>header`, `.modal>footer` |
| Empty evidence panes still render at full size ("No unique commits", "No changed files"). | Merge with an already-merged branch |

## Sources

- Microsoft Windows UX guidelines: [Dialog boxes](https://learn.microsoft.com/en-us/windows/win32/uxguide/win-dialog-box), [Text](https://learn.microsoft.com/en-us/windows/win32/uxguide/text-ui), [Command buttons](https://learn.microsoft.com/en-us/windows/win32/uxguide/ctrl-command-buttons), [Layout](https://learn.microsoft.com/en-us/windows/win32/uxguide/vis-layout). These are the most detailed. They date from the Windows 7 era, but the reasoning still holds.
- Apple HIG: [Alerts](https://developer.apple.com/design/human-interface-guidelines/alerts), [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)
- [GNOME HIG: Dialogs](https://developer.gnome.org/hig/patterns/feedback/dialogs.html)
- IntelliJ Platform UI guidelines: [Button](https://plugins.jetbrains.com/docs/intellij/button.html), [Layout](https://plugins.jetbrains.com/docs/intellij/layout.html), [Validation errors](https://plugins.jetbrains.com/docs/intellij/validation-errors.html). This is our stated benchmark.
- Nielsen Norman Group: [Visual hierarchy](https://www.nngroup.com/articles/visual-hierarchy-ux-definition/), [Modal dialogs](https://www.nngroup.com/articles/modal-nonmodal-dialog/), [Confirmation dialogs](https://www.nngroup.com/articles/confirmation-dialog/), [OK–Cancel order](https://www.nngroup.com/articles/ok-cancel-or-cancel-ok/), [Button states](https://www.nngroup.com/articles/button-states-communicate-interaction/), [Progressive disclosure](https://www.nngroup.com/articles/progressive-disclosure/)
- [Atlassian: Modal dialog](https://atlassian.design/components/modal-dialog/usage), [GitHub Primer: Dialog](https://primer.style/product/components/dialog/guidelines/), [Primer: Confirmation dialog](https://primer.style/product/components/confirmation-dialog/)
- [Smashing Magazine: Hidden vs. disabled](https://www.smashingmagazine.com/2024/05/hidden-vs-disabled-ux/)

Material Design 3 could not be read (the page renders client-side) and is not used here.

## Principles

Each principle gives the research behind it, then the Branchwork rule it leads to.

### 1. One focal point, three levels of text

*Research.* Windows layout guidance asks for one focal point in the upper left and few font sizes. It says to remove any element whose removal doesn't hurt. NN/g recommends at most three type sizes, at most two large elements, and limited contrast variations. Windows splits dialog text into a *title*, a *main instruction* (larger than the body, the one sentence that tells the user what's happening) and *supplemental* text. Apple says the title should describe the situation, with informative text "only if it adds value".

*Rule.* Dialog text uses exactly three levels:

| Level | Use | Style |
| --- | --- | --- |
| Title | The command or object (`Merge`, `Push`, `Discard local changes`) | 15px / 600, `--color-text` |
| Main statement | Body text, including the single **verdict** line in review dialogs (principle 3), which is 600 weight | 13px / 400, `--color-text` |
| Detail | Labels, refs, OIDs, counts, footnotes | 12px / 400, `--color-muted` |

Nothing else in the dialog is larger or heavier than the verdict. The subtitle (repo · branch) is detail level.

### 2. Group with space, not lines

*Research.* Windows prefers the lightest grouping that works: layout first, then separators, then group boxes. It specifies tighter spacing inside groups than between them (5px label to control, 7px related, 11px unrelated, at 9pt). NN/g says heading-to-content spacing must be tighter than spacing between groups. JetBrains uses vertical insets to split controls into groups.

*Rule.* Use a 4px spacing scale. Label to control: 4px. Items within a group: 8px. Between groups: 16px. Dialog padding: 20px. Remove the header rule. Keep the footer rule only when the body scrolls (the large review dialogs), so the actions stay visibly separate from scrolled content. Don't nest borders: use a bordered panel only around the evidence region (commit list and diff).

### 3. Review dialogs lead with the verdict

*Research.* Windows: the main instruction is one specific sentence, and everything else is supplemental. Users scan; they don't read. NN/g and Apple: a confirmation must restate the specific effect, and "Are you sure?" is useless. NN/g progressive disclosure: put the most important information on the first layer, and use at most two layers.

*Rule.* Every review dialog (merge, push, pull, rebase, reset, discard…) shows, top to bottom:

1. **Target in the controls.** The title names the target (`Merge into main`). The subtitle carries the repo and the target's short OID. Each ref picker shows the short OID beside the branch name. This keeps DESIGN.md principle 9 (identify the exact ref and commits) without adding sentences.
2. **Verdict.** One short line with a status icon *and* text (DESIGN.md principle 7): what will happen, or what blocks it. When there's a blocker, the blocker is the verdict. Examples: ⚠ *Commit or stash local changes first.* · ✓ *Creates a merge commit* · ○ *Already merged* · ⚠ *No upstream branch*.
3. **Evidence.** The commit list and diff, shown only when the action can run and there is something to show.

**Copy budget.** Aim for one line of prose per dialog, under ten words. Add a second line only when it changes the decision, for example a consequence that can't be seen anywhere else. Don't explain what the buttons do (Apple), and don't repeat the title or anything a control already shows (Windows). Ask of each sentence: would the user act differently without it? If not, delete it.

### 4. Exactly one emphasized action

*Research.* Windows, JetBrains and GNOME each require exactly one default button. NN/g and Primer require one primary, a quieter secondary, and a tertiary for optional actions. Apple and GNOME allow up to three buttons in an alert. Every source requires specific verb labels instead of OK/Yes.

*Rule.*
- Each footer has **at most one** `primary` or `danger` button that is enabled.
- The footer has two zones. **Right:** `Cancel` immediately left of the main action. This matches Apple, GNOME, Atlassian, Primer and the current Branchwork order, so existing users see no change. **Left:** utility actions (`Remotes`, `Review again`, `Review pull…`) as `ghost` buttons. Primer allows secondary actions on the left, and Windows puts Help bottom-left.
- The right zone has at most three buttons. If a dialog needs more, it is doing more than one task (principle 6).
- Button variants mean *action importance* only. A selected state uses `.segmented` or `aria-pressed`, never `primary`.

### 5. A blocked dialog points to the way forward

*Research.* This is where sources disagree. Windows says don't disable commit buttons unless the reason is obvious, and otherwise keep them enabled and explain on click. JetBrains and GNOME disable the confirm button until required input is supplied. Smashing says to explain every disabled state. DESIGN.md principle 1 already requires "a disabled action with a reason".

*Rule.* Keep the main action visible and disabled, so the dialog's purpose and the button's position stay stable (DESIGN.md principle 6). The reason is the verdict line (principle 3), not a tooltip. When one action resolves the blocker (`Review Local Changes`, `Remotes`, `Review again` after the checkout changed), **that action takes the primary emphasis**. The disabled main action falls back to a plain disabled style, and the faded blue goes away. A dialog still has exactly one thing that looks clickable and important.

### 6. One task per dialog

*Research.* Windows: a dialog covers a single task or step. Atlassian: "a single task or message", with no nesting. Apple: one sheet at a time, and complex flows belong in a window. NN/g: complex, multi-step work deserves a page.

*Rule.* A dialog has one commit action, the footer's main action. Commit buttons inside the body mean the dialog holds several tasks, so split it. Examples: Remotes (edit remote | set upstream) becomes two focused dialogs or a list-plus-detail view. Branch divergence drops its in-body "Review divergence" button and reviews on input change, as Merge already does. Long-running or editor-like work (conflicts, interactive rebase) keeps its full-size surface; that already matches the surface guide.

### 7. Destructive actions are explicit, never the default

*Research.* Windows, JetBrains, GNOME, Apple and Primer all agree: never make a destructive action the default or the initial focus, and always offer Cancel. Apple uses the destructive style for consequences the user didn't directly choose. NN/g: state what will be lost and use outcome-named labels. Everyone prefers undo over confirmation where possible.

*Rule.* Destructive actions use `danger` style. The title names the outcome and count (`Discard 2 files`) and updates as the selection changes. Initial focus goes to the first input or to Cancel, never to the danger button. When something can't be undone, the verdict says so in a few words ("This can't be undone"), rather than in a muted line at the bottom as `DiscardConfirmModal` does today. Per-item exceptions go in a small tag on the row (`keeps staged`), not in a sentence.

### 8. Errors appear where they happen

*Research.* JetBrains: no errors in message boxes. Show them inline at the field, or above the commit buttons for remote or deferred checks. Windows: put errors close to the input, and move focus to the first bad field.

*Rule.* Field problems appear under the field. Operation failures replace the verdict (error icon, same position), so the eye already knows where to look. The separate red box above the body stays only for failures unrelated to any visible content.

## Which actions need a dialog at all

Before restyling any dialog, ask whether it should be one. Every source treats a blocking dialog as the most expensive surface:

- **NN/g:** modals are for critical warnings and information needed to continue, not for nonessential content.
- **Apple:** use a sheet for a scoped task, and a window for complex or prolonged work. Don't show an alert just to inform.
- **Windows:** use modeless UI for frequent, ongoing tasks. Prefer in-place UI and task panes. Use a single task or step per dialog.
- **GNOME:** prefer inline controls, toasts and undo.

DESIGN.md's surface guide already maps needs to surfaces. This audit applies that guide to all 39 dialog surfaces in the codebase (36 files in `lib/modals` plus 3 inline modals in `CommandBar` and `LocalChangesView`).

### The test

1. **Is it a quick choice from a list?** Use an anchored popup or a context menu.
2. **Is it reading, browsing or editing that you return to?** Use a tab, a pane or a sidebar section.
3. **Is it a preference that applies immediately?** Use a popover beside its control.
4. **Is it one short input on a visible object?** Edit it inline, or in a popover anchored to the object.
5. **Can the effect be undone easily?** Run it directly and show a toast with **Undo**.
6. **Otherwise it's a consequential decision** (it rewrites history, publishes, can't be undone, or needs review before writing). Use a focused dialog. Ordinary current-branch Pull and Push are explicit exceptions: use fast-forward-only Pull and start Push directly only when tracking counts confirm no incoming commits. Keep a focused review for diverged Pulls, branch-targeted pushes, unknown or moved destinations, and force pushes.

### Result

**Delete: unused.**
- `StashPickerModal`, `SwitchBlockedModal`. Nothing imports either one.

**Context menu or dropdown.** Use the existing `ActionContextMenu`.
- `QuickRewriteModal`, step 1 ("Commit actions"). This is a list of 15 action buttons, so it's a menu rendered as a dialog. The commit row already has a context menu. The "…" button should open the same menu anchored to it. Steps that rewrite history (reword older, squash, drop) keep their review dialog.
- `FilePatchExportModal`. Make it a menu (*Export staged / unstaged / combined patch…*) followed by the native save dialog.
- CommandBar "Assign shortcut". It stacks a dialog on a dialog just to pick one value. Make it a submenu or an inline select in the palette row.

**Anchored popup.** This needs a new `Popover` component: the codebase has none, and `ActionDropdown` is unused and lacks Escape and outside-click handling.
- `BranchPickerModal`. The surface guide's own example says the branch picker is a quick choice and belongs in an anchored popup.
- The Merge toolbar button's branch chooser. Pick the branch in a popup, then open the merge review dialog for the decision. The click count stays at three.
- `CreateBranchModal`. A name plus a checkbox, anchored to the `+` or to the commit row it came from.
- Rename branch (`GitOperationModal` `rename`). Edit it inline on the sidebar row.
- Create tag (`GitOperationModal` `tag`). A name field in a popover anchored to the commit.
- Set upstream (part of `RemoteSettingsModal`). A remote-branch picker anchored to the status bar's upstream button.
- `LayoutModal` and CommandBar "Customize toolbar". Both are preferences that apply immediately, so use a popover panel beside their icons.
- `KeyboardShortcutsModal`. Reference information, so it shouldn't block. Use a popover from the help icon.

**Command palette: popup at the top, no dimmed backdrop.**
- CommandBar "Find action" and `RepoSwitcher`. Both are keyboard quick-open lists. They keep their behaviour but drop the modal backdrop.

**Tab or editor.** The surface guide lists diff, comparison and conflict resolution under "Editor or tab". `CommitDiffOverlay` tabs already exist.
- `CompareRevisionsModal`. Open the comparison as a tab, so you can keep it open and come back to it.
- `ConflictEditorModal`. Open it as an editor tab next to the conflicted file list. The surface guide names conflict resolution explicitly.
- `RevisionTreeModal` and `LineInspectionModal`. Both are read-only browsing; use a tab.
- LocalChanges "Expanded diff". This is a full-screen modal used as a maximize. Make it a maximize toggle on the diff pane. That also removes the stacked discard-hunk dialog.

**Sidebar section or view.**
- `TagsModal` and `StashPreviewModal`. The sidebar's Tags and Stashes sections currently hold only a "Manage…" button. List the items there, and use the context menu for row actions.
- `HistoryBackupsModal` and the `WorktreesModal` list. Show them as a sidebar section or a checkout view. *Add worktree* stays a small dialog. *Remove* keeps its confirmation.
- `BranchDivergenceModal`. This is a read-only list of incoming and outgoing commits. Make it a Log filter (`main..origin/main`). The incoming and outgoing views already exist, but each holds only a button that opens this dialog.
- Remote management (the rest of `RemoteSettingsModal`). Move it to a Remotes view. This also resolves its two-tasks-in-one-dialog problem.

**Inline.**
- `AmendCommitModal`. Make it an **Amend** toggle in the commit composer that pre-fills the last message, as JetBrains does. A history backup is still saved.
- `RecoveryModal`. Put Continue, Skip and Abort in the operation banner, which is already visible when Git stops. Skip and Abort keep a confirmation dialog.
- `SampleRepoModal`. A single path field in the welcome card.
- Stash *save* (part of `StashActionModal`). Use a message field and an *include untracked* checkbox where the Stash action lives. *Apply and keep* and *Apply and remove* run directly with a result toast.

**Keep as a dialog.** These are consequential decisions, and the visual redesign applies to them.
- Merge review (`GitOperationModal`), Pull and Push review when a strategy or destination needs attention (`NetworkActionModal`), rebase, reset (`ResetModal`), delete branch, undo latest commit, the reword, squash and drop reviews, `InteractiveRebaseModal`, `AutosquashModal` and `BatchSeriesModal`.
- Destructive confirmations: `DiscardConfirmModal`, `DeleteUntrackedModal`, `DiscardHunkModal`, `BranchCleanupModal`, `StaleTrackingModal`, stash *drop*, worktree *remove*, and recovery *skip* and *abort*.
- `WorktreesModal` *add*. It has several inputs and creates files on disk.

**Decided: keep a short review.**
- Cherry-pick, revert and check out revision (`GitOperationModal`). JetBrains runs these straight from the menu. Branchwork's only undo for them is a reset, and a true undo needs a hard reset that can destroy local edits. They keep a one-verdict review instead (DECISIONS.md).

Overall, about 15 of the 39 surfaces stay as dialogs. The rest become lighter surfaces that already exist in the app or follow its surface guide.

## What changes centrally

Most of the work is shared, so every dialog benefits at once:

- `Modal.svelte`: title level, subtitle as detail level, no header rule, footer split into a `utility` snippet (left) and the existing `footer` (right), and the footer rule only for `lg`/`xl`.
- A `Verdict` component (status icon plus one short line), used by every review dialog. Ref pickers show the short OID beside the branch name.
- Button styles: a distinct disabled style (no faded primary), and `ghost` used for utilities.
- Spacing in `app.css` on the 4/8/16 scale.

Then apply the redesign only to the dialogs the audit keeps. Moving the others to lighter surfaces is separate work. Suggested order:

1. Visual pass on the kept dialogs: Merge, Push/Pull, then the destructive confirmations.
2. Delete the unused dialogs. Turn Commit actions and patch export into menus.
3. Add a `Popover` component. Move the branch picker, create branch, layout and the other quick choices into it.
4. Move the read-only browsers (compare, tree, line inspection, stashes, tags, divergence) into tabs and the sidebar.
5. Inline changes: amend, recovery in the banner, and stash save.

Steps 3–5 change where things live, not just how they look. Each one needs its own product review against DESIGN.md: click counts, focus return and keyboard routes.

## Progress

Done (2026-12-13):

1. The visual pass covers Merge, Push/Pull, the destructive confirmations, and the reset, interactive rebase, autosquash and series reviews.
2. Unused dialogs are deleted: `StashPickerModal` and `SwitchBlockedModal`.
   - **Commit actions** is a menu shared by the Log row and the inspector's … button (`lib/git/commitActions.ts`). Edit message, squash through HEAD and drop open `RewriteCommitModal` directly.
   - Patch export is a menu (staged, unstaged, since last commit), and the save step follows directly (`lib/git/patchExport.ts`).
3. `Modal` has a `popover` presentation: anchored to the opener, with no backdrop. A click outside closes it and focus returns to the opener. The branch switcher, create branch, repository switcher, Find action, Workspace layout, Customize toolbar, shortcut assignment and Keyboard shortcuts use it.
4. The sidebar lists Tags (the newest ten, with **All N tags…** for search and sort) and Stashes. A stash row opens its preview directly. Writes keep their review.
5. Amend is a composer toggle, and the draft is restored afterwards.
   - The interrupted operation is the Recovery view: conflicts and **Continue** are inline, while **Skip commit** and **Abort** confirm.
   - The sample repository asks for its folder in the welcome card.

6. Compare opens as a diff tab. A tab entry can carry a `base` commit, which the backend validates as a full commit ID, so the overlay's file list, review marks, F8 and remembered file work for comparisons too. **Compare with HEAD** on a branch, tag or commit opens the tab directly. The toolbar's Compare is a small popover that asks for the two revisions.
7. Remotes, Outgoing and Incoming commits, Worktrees and History backups are checkout views in the activity rail. `Modal` has an `inline` presentation for this, so their content keeps the shared layout without a backdrop or a close button.
8. Rename branch and Create tag open as popovers. Set upstream from the status bar opens the Remotes view.

9. Revision trees, line inspection, conflicts and the stash list open as tool tabs beside the diff tabs (`toolTabs` store). They share the tab strip and its keyboard model, stay mounted while the editor is open so a conflict draft survives switching tabs, and are not restored after a restart because they show live Git state. Closing the last tool tab returns to the open diff, or closes the editor.
10. Local Changes' expanded diff is a maximize toggle that covers the file list in place. Escape or **Restore diff** returns to the split and focus goes back to where it was. The file list and the commit draft stay mounted.
11. Stash save opens as a popover from **Stash changes** (+). It keeps its file review and message field. Apply and drop stay blocking reviews.

Nothing from the original audit is still open.

## How we'll check it

- **Squint test** (NN/g): blur a screenshot of each dialog. The title, the verdict and the main action should be the only three things still readable, in that order. Each dialog meets the copy budget.
- **Guard test**: every rendered `Modal` footer contains at most one enabled `.primary`/`.danger` button, and no `primary` variant is used for selection state.
- **Behavior tests**: when blocked, the resolving action is the emphasized one, and initial focus never lands on a `danger` button.
- Before/after screenshots of each changed dialog in dark and light themes, in the browser sample and natively.

## Decisions needed

1. **Blocked primary (principle 5).** The resolving action takes the emphasis, and the main action stays visible but plain-disabled. *Recommended.* The alternative is to keep today's faded primary and only restyle.
2. **Utility actions on the left (principle 4).** `Remotes` and `Review again` move to the left side of the footer as quiet buttons. Cancel and the main action stay where they are today.
3. **Splitting multi-task dialogs (principle 6).** The audit resolves Remotes and Branch divergence: both leave the dialog surface entirely.
4. **The dialog audit.** Do you accept the classification above, and the order? It is a bigger change than the restyle, because roughly 24 surfaces move.
5. **Cherry-pick, revert and check out revision.** Decided: keep a short review dialog (see above).
