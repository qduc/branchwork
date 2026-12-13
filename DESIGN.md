# Branchwork interaction design

Branchwork should feel familiar to someone who uses the JetBrains Git tools every day. Optimize for a developer repeating a workflow hundreds of times. A good default works immediately. Customization lets the developer adapt it to a task or a personal preference.

## Eleven principles

1. **Keep daily actions one click away.** From the relevant visible object or workspace, one click should start Pull, Push, Commit, Merge, Compare or Diff. Count menu opens as clicks. Choosing a destination, entering a message and reviewing consequences are separate decisions. Show a disabled action with a reason when the action is temporarily unavailable.
2. **Act on the object under the pointer.** Right-click and Shift+F10 should offer the same appropriate commands. Make the target clear, including the scope of a multi-selection. Right-clicking outside a selection targets the clicked object. Group actions consistently with inspection first, changes next, and destructive actions separated at the end. Esc dismisses the menu and restores focus.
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

The default toolbar starts all six daily workflows directly. Keep the toolbar, Find action and custom shortcuts on the same command list. Hidden buttons remain searchable. Toolbar settings are personal. Task layouts are temporary until explicitly saved by name per checkout. Preserve a legacy saved layout as Custom. Narrow windows use a temporary drawer so resizing leaves the wide layout intact. Pinned commit diffs belong to the checkout session. Keep the existing confirmation steps when changing any entry point.

Dockable panes, full keymaps and portable settings are future possibilities. Keep those decisions separate from the current interaction guarantees.

## Workflow guarantees

- Refresh the displayed local patch on refresh and check for external edits on focus and periodically while visible. Validate the displayed snapshot when staging its file, including batch actions. If it changed, refresh and let the user review again. Scope filtered discard to visible tracked unstaged targets. Offer undo only for newly staged whole files while all targets are visible and the branch, HEAD and index still match.
- Keep the draft cursor, Log position, selected commit and file, comparison choices, and review progress scoped to the checkout session. Keep review marks separate by commit and parent. Back and Forward should retrace deliberate navigation. Preserve favorite refs and grouping across restarts. Keep recent branches separate from Log filters.
- Show destination and direction alongside the commits, files and patch in integration reviews. Aggregate changes since the common ancestor describe one side of the comparison. They cannot predict the resolved merge. If Pull fetches a new tip, require another review before integration.
- A count should help decide the next action. Show staged files on Commit and known incoming and outgoing commits on Pull and Push. Distinguish unknown tracking and fetch age from a known zero. Fetch stays manual until the user chooses an interval for that checkout, branch and remote destination. Never schedule integration.
- Use F7 for changes and F8 for files in a commit review, with Shift to reverse. Keep context and whitespace controls in read-only review so staging targets remain explicit. Whole-file staging follows the file by default. Advancing and retaining a read-only preview are personal preferences.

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
