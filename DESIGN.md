# Branchwork interaction design

Branchwork should feel familiar to someone who uses the JetBrains Git tools every day. Optimize for a developer repeating a workflow hundreds of times. A good default works immediately. Customization lets the developer adapt it to a task or a personal preference.

## Eleven principles

1. **Keep daily actions one click away.** From the relevant visible object or workspace, one click should start Pull, Push, Commit, Merge, Compare or Diff. Count menu opens as clicks. Choosing a destination, entering a message and reviewing consequences are separate decisions. Show a disabled action with a reason when the action is temporarily unavailable.
2. **Act on the object under the pointer.** Right-click and Shift+F10 should offer the same appropriate commands. Make the target clear, including the scope of a multi-selection. Right-clicking outside a selection targets the clicked object. Group actions consistently with inspection first, changes next, and destructive actions separated at the end. Hover, click or Right Arrow opens a submenu beside its parent so neighboring commands stay visible. Left Arrow or Esc returns one level. Esc at the root dismisses the menu and restores focus.
3. **Keep the next action close.** Put staging controls beside files and hunks, the composer below the staging list, and the next step after a commit nearby. After staging, retain a meaningful selection. Never move a new destructive target under a repeated click.
4. **Match the surface to the decision.** Let people keep looking at the context they need. Use the surface guide below. Reserve blocking dialogs for decisions that genuinely need uninterrupted attention.
5. **Separate preview from opening.** A single selection or arrow key should update a preview without stealing focus or changing Git state. Where tabs exist, double-click or an explicit open command keeps the view. Give keyboard users an equivalent route. Closing a view returns to its opener.
6. **Preserve spatial memory.** Keep controls stable during loading. Restore the relevant selection, filters, scroll, pane sizes and drafts. Keep file lists steady when commit messages wrap. Use compact aligned rows, subtle dividers, and a clear distinction between the active selection and background context.
7. **Make Git state explicit.** Distinguish the checked-out branch from the history filter, HEAD from the index, and staged from unstaged edits. Label both sides of a comparison. Show pending operations, conflicts and sync state where relevant. Use text or symbols alongside color.
8. **Keep browsing responsive.** Show feedback immediately, keep unrelated work available, and give long operations progress and cancellation where safe. Ignore stale responses after a selection or checkout changes. Keep existing data visible during refresh when safe.
9. **Protect work and support recovery.** Preview what will change and identify the exact repository, ref, files or commits at risk. Revalidate snapshots before writes. Explain failure and the next safe step. Offer recovery when available. Preferences must never bypass safeguards against data loss or publishing to the wrong destination.
10. **Support progressive expertise.** Keep commands discoverable by mouse and keyboard. Use visible focus, accessible names, shortcut hints and consistent menu ordering. Share eligibility, targeting and execution logic across toolbar, menus, shortcuts and any action palette. Avoid hover-only functionality.
11. **Let users shape their workspace.** Keep a useful default and provide reversible choices close to the affected control. Distinguish personal defaults, per-repository state and temporary task layouts. Preserve saved choices during upgrades, tolerate missing or invalid values, and make reset predictable. A layout reset must leave drafts and Git data intact.

## Surface guide

| Need | Preferred surface | Example |
| --- | --- | --- |
| Frequent global command | Stable toolbar | Pull or Push with tracking counts |
| Action on a specific object | Context menu or row control | Compare a commit, stage a file |
| Quick choice | Anchored popup | Branch picker |
| Repeated inspection beside a list | Resizable side pane | Changed files and commit details |
| Sustained reading or editing | Editor or tab | Diff, comparison, conflict resolution |
| Consequential decision | Focused review dialog | Confirm discarding named changes |
| Background work or result | Status area or notification | Fetch progress, actionable error |

## Baseline and direction

Preserve the current Log, Local Changes, workspace launcher and diff workflows described in [the Git UI study](docs/git-ui.md). Existing choices include density, pane sizing, sidebar visibility and diff layout. The layout should remain useful at narrow widths. Keep primary commands accessible when secondary information collapses.

The default toolbar starts all six daily workflows directly. Keep the toolbar, Find action and custom shortcuts on the same command list. Hidden buttons remain searchable. Toolbar settings are personal. Task layouts are temporary until explicitly saved by name per checkout. Preserve a legacy saved layout as Custom. Narrow windows use a temporary drawer so resizing leaves the wide layout intact. Pinned commit diffs belong to the checkout session. Ordinary Pull and Push start directly from the current-branch toolbar; preserve review for diverged Pulls, uncertain Push destinations, and branch-targeted Pushes.

Dockable panes, full keymaps and portable settings are future possibilities. Keep those decisions separate from the current interaction guarantees.

On Linux, the workspace, checkout and review headers share the title bar so more history fits on screen. Reserve space for dragging and keep window controls available during reviews and dialogs. File opens the native menu and offers the system frame for desktops with different window conventions. Apply that preference at launch so GTK can choose the frame before showing the window.

## Workflow guarantees

- Let a newcomer practice a real partial commit without configuring a Git identity. Keep the sample local and use a new folder the user chooses. A repository opened from the desktop menu belongs in the switcher immediately.
- Two checkouts can have the same name, branch and tip. Carry their distinguishing folders from the workspace and filtered switcher into the header, Git reviews and delayed results. Keep the short name when it is unique.
- When a first commit needs an author, explain how to set the checkout’s identity and keep the original Git diagnostic available. Leave the draft and staged work ready to retry. Never invent a user's identity.
- Announce a menu button only when activating it opens a menu. For rows with separate contextual actions, expose Shift+F10. When a path occurs twice in Local Changes, a screen reader should identify which side has focus and what Space will do, including the size of any selection it affects.
- Let Escape undo a search before leaving the view. When a list filter has text and focus, clear the text and keep focus there so the user can try again. A held key must not also close the editor. Preserve explicit dialog dismissal and composition of text.
- Keep partial-file review continuous. Show the other side of the index from the diff, including when expanded. In a staged-only review, the unstaged counterpart is for inspection so the review cannot silently broaden the set of edits. After committing the index, return to the saved file filter and follow remaining edits in the same file when visible. If no edits remain, offer **View commit**. Never steal focus from someone who has already moved on.
- Inside changed lines, highlight the words that actually differ so the eye lands on the edit instead of the whole line. Whitespace-only edits and full rewrites keep the plain line background. The highlight is presentation only: line text stays verbatim for copy, search and screen readers.
- Color code syntax in diffs when the file type is known, after the diff is already readable. Leave prose and unknown types plain, because a wrong color costs more attention than none. Added, removed and changed-word marks stay the strongest signal, so syntax colors avoid red and green and stay legible on every diff background. Coloring never replaces line elements, and a failure leaves the plain diff. Read the old file from the local repository so a hunk that starts inside a comment, string or `<script>` is colored correctly, and fall back to the hunk alone when that file is unavailable, over 1 MiB, or doesn't match the patch. Files that mix languages stay plain without it. Speed comes first: the diff never waits for color, parsing yields to scrolling, and work stops when the reader moves on.
- After staging or unstaging a whole hunk, continue keyboard navigation at the next surviving hunk, falling back to the previous one at the end. Only follow a matching change in the same diff. Keep the file selection visible but subdued while focus is elsewhere.
- Undo leaves changes unstaged by default. Offer staged recovery so a committed hunk can stay separate from later edits in the same file. Open staged review for that choice and reuse the message only if the current branch has no draft. Retire commit confirmation and its Push shortcut when the tip or branch changes.
- Keep each branch’s draft and cursor separate within the checkout session so a second task cannot overwrite unfinished wording. After a blocked switch, keep the destination beside the local edits. Stashing and retrying are separate decisions. If the destination moves, require a new choice. On return, let the developer review saved work from a clean Local Changes view.
- Selecting an outgoing commit only changes the preview. For multi-commit Push, keep the total on the confirmation button so inspecting one commit cannot be mistaken for limiting publication. Apply the same rule in Sync.
- Retire a stale Push review. If the remote tip moved, focus **Fetch & review changes**. If the destination changed, focus **Review again** before contacting it. Leave retry available for temporary transport failures.
- Refresh the displayed local patch on refresh and check for external edits on focus and periodically while visible. Validate the displayed snapshot when staging its file, including batch actions. If it changed, refresh and let the user review again. Scope filtered discard to visible tracked unstaged targets. Offer undo only for newly staged whole files while all targets are visible and the branch, HEAD and index still match.
- Show the same branch and commit actions on the Log row and in its inspector. Match exact branch tips by commit ID so abbreviated decorations and hidden refs never change the target. Keep a single branch directly accessible. When several branches share a tip, group them under **Branches (N)** so the commit commands stay in reach. Returning from a branch restores the branch list’s focus and scroll position. Name the merge destination and preserve the chosen branch through Push review and upstream settings, even when another branch is checked out.
- Keep the draft cursor, Log position, selected commit and file, comparison choices, and review progress scoped to the checkout session. Keep review marks separate by commit and parent. Back and Forward should retrace deliberate navigation. Preserve favorite refs and grouping across restarts. Keep recent branches separate from Log filters.
- Start Merge with Git’s configured fast-forward policy. A one-time override leaves Git settings intact. Offer a stop before committing only when a merge commit will be created, then open Finish merge for review. Use the selected branch name for the subject and the validated commit ID for integration so a moving ref cannot change the target.
- Show destination and direction alongside the commits, files and patch in integration reviews. Aggregate changes since the common ancestor describe one side of the comparison. They cannot predict the resolved merge. If Pull fetches a new tip, require another review before integration.
- A count should help decide the next action. Show staged files on Commit and known incoming and outgoing commits on Pull and Push. Distinguish unknown tracking and fetch age from a known zero. Fetch once when the app opens a checkout or the user switches repositories. Keep the recurring interval opt-in, run the one-shot fetch in the background, and never integrate incoming commits automatically.
- Use F7 for changes and F8 for files in commit, comparison and stash reviews, with Shift to reverse. Support these shortcuts and Find from the active review tab as well as the patch. Keep the checked-out branch visible. Switching directions in a commit comparison should restore each side’s page, commit, parent and file until the comparison targets change.
- Keep context and whitespace controls in read-only review so staging targets remain explicit. Whole-file staging follows the file by default. Advancing and retaining a read-only preview are personal preferences.
- Keep common targets steady while counts load. Distinguish files by basename and show the directory when names repeat. Keep the full path and commit ID available for inspection. Show the source of a stash patch because staged and unstaged versions of the same file can differ.
- A file action works on the visible scope of its staging group. Right-clicking a group or tree folder targets every matching file inside it, including folded descendants, and uses the app menu. State how many checked files it will skip, including when every check is hidden. Committing records the whole index. Show the hidden staged count in the composer and offer to review all staged files without losing the original filter or folds.
- Leave the Git index lock available to other tools during a status refresh. Read paths and the staged tree from one snapshot. Recheck against live Git state before writing, even if the list of filenames looks identical.
- For a patch export, keep checked files scoped to their visible group. Include both sides of a partially staged file only through an explicit combined export. While reviewing the index, every export route stays limited to staged changes.
- A commit series can span multiple pages. Count hidden selections, let the user remove them and show the entire series before applying it. Never silently take a subset to fit a limit.
- Keep checked branches across searches when the next step reviews the entire selection. Disclose hidden checks and let the user remove them. For direct removal of stale tracking references, apply only the visible checks. Require a new review if the remote changed.
- Carry the selected lines from a revision preview into blame and line history. Resume the same scroll position and selection when the developer returns to that file at that revision.
- Switching repositories is an interruption. Resume the open review on return. Esc leaves the editor and returns focus to a useful control near the opening action.
- Keep unresolved files separate from staged files. Distinguish deletion from staging an empty file. Keep an edited resolution separate from outside changes until the user chooses which text to use. Confirm replacing a draft with a whole file. Acknowledging remaining markers applies only to the reviewed text. After staging, focus the next recovery decision. Say when continuing creates a merge commit and which edits it records.
- Associate delayed results with the checkout and branch that initiated the operation. A failure must leave the user's message available for correction. Changing tasks during a write must never clear newer text or show success for a different target.
- Check the actual index and working files before destructive operations. A hidden change, a staged submodule pointer or an ignored file at a new destination can be valuable even if an ordinary diff omits it. Account for intermediate paths and directory moves during replay. Detect a changed recovery target before discarding work and explain how to inspect it again.
- Keep a failed preference save distinct from a failed Git operation. Preserve usable session state and explain when it cannot be saved. A damaged list of recent items must not prevent the desktop app from opening saved repositories.

## Dialogs

A blocking dialog is reserved for consequential decisions: rewriting history, publishing, irreversible writes, or a review before writing. Quick choices, browsing, preferences and single inputs use the lighter surfaces in the surface guide. [Dialog design](docs/dialog-design.md) records the research, the audit of every current dialog, and the migration order.

- **Lead with one verdict.** Below the controls, one short line with an icon and text says what will happen or what blocks it. When something blocks the action, the blocker is the verdict. Keep prose to about one line. The exact refs stay visible as short IDs in the title, subtitle and pickers, not as extra sentences.
- **Show evidence only when it can be acted on.** The commit and diff review appears once the action could run.
- **Emphasize exactly one action.** The footer's right side holds Cancel and the main action. Utilities such as refresh, Remotes or Fetch sit on the left as quiet controls. While the main action is blocked, it stays in place, plainly disabled, and the step that resolves the blocker carries the emphasis.
- **Open quick choices beside their control.** Switchers, short inputs and preferences open as popovers anchored to the button that opened them. They have no backdrop, close with Escape or a click outside, and return focus to the opener. Menus replace dialogs that only listed commands.
- **Browse and manage in place.** Comparisons, revision trees, line inspection, conflicts and stash previews open as tabs beside diff tabs. Remotes, incoming and outgoing commits, worktrees and history backups are checkout views, so the user keeps the rest of the checkout in reach.
- **Use text levels sparingly.** Title 15px, body 13px, detail 12px muted. Separate groups with space rather than rules. A footer rule appears only on large dialogs, where the body scrolls.

## Product review

Use these questions when choosing an approach and again after trying it. Follow a real task through the UI. Focus on the questions that reveal friction in that task.

- **Before acting**, what does the developer need to know? Can they see it where they decide? Can they tell whether the information is current, stale or unavailable?
- **While working**, which decisions are unnecessary? What would an experienced developer expect to happen here, and how could someone discover it on their first day?
- **After acting**, can they tell what changed and reach the likely next action nearby? If the operation fails, can they understand why and recover safely?
- **After an interruption**, which file, selection, scroll position or draft would they have to reconstruct? Try switching away and back.
- **On the hundredth repetition**, which click, pointer movement, wait or focus change would wear on them? What could we remove while preserving capability and safety?
- **Across different ways of working**, does the default make sense immediately? Where would a reversible preference help without making everyone configure the tool?
- **Compared with their previous Git client**, what would they miss if they switched back? Point to a concrete moment in the workflow that earns that preference.

## Review a change

Run `pnpm -C ui run guard:design` from the repository root. The same behavior tests run in Desktop validation. They cover representative interactions. Review the affected paths below by hand as well.

- Compare before and after from the same starting object. Record clicks, pointer travel, keyboard steps, and the location of the next action. Explain any extra step.
- Use a different target from the current selection. Verify right-click, keyboard activation, cancellation and focus return. Check that browsing never writes to Git.
- Try light and dark appearance, narrow and wide windows, default and customized settings. Check long paths and wrapped messages. Reopen the view to verify persistence.
- Exercise empty, busy, failed and changed-underneath states where relevant. Switch repositories during a read. Verify that stale data cannot redirect an action.
- For writes, use a disposable repository and verify the index, working tree and history independently. Include a partially staged file where relevant.
