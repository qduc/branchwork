# Decisions

- Base dialog changes on cited design guidelines, not taste. Record the source next to each rule in docs/dialog-design.md. — The user asked for research-backed design rather than vibes. (2026-12-13)
- Keep dialog copy to one short verdict line. Show refs as short IDs in controls, not as sentences. — The user found the first mockups too wordy. (2026-12-13)
- Use a blocking dialog only for consequential decisions. Move quick choices, browsing, preferences and single inputs to popups, menus, tabs, the sidebar or inline. Follow the audit and order in docs/dialog-design.md. — The user accepted the dialog audit. (2026-12-13)
- While a dialog's main action is blocked, keep it in place, plainly disabled, and emphasize the action that resolves the blocker. Put utilities on the left of the footer. — These were accepted with the dialog audit. (2026-12-13)
- Cherry-pick, revert and check out revision keep a short review dialog instead of running with an Undo toast. — The only undo available is a reset, and a true undo would need a hard reset that can destroy local edits. (2026-12-13)
- Stash apply, apply-and-remove and drop keep their review even though the sidebar now lists stashes. — Applying onto a dirty tree can conflict with local edits, and drop can't be undone. (2026-12-13)
- Quick choices and preferences open as popovers anchored to their button. Popovers have no backdrop, close on a click outside and return focus to the opener. — This is the surface guide's popover tier, built on the shared Modal so Escape, focus and errors behave the same. (2026-12-13)
- Compare opens as a diff tab with a validated `base` commit, and management lists (Remotes, Incoming/Outgoing, Worktrees, History backups) are checkout views. — Browsing shouldn't block the checkout, and the diff tab already provides file navigation and review marks. (2026-12-13)
- Revision trees, line inspection, conflicts and stash previews are session-only tool tabs in the diff editor; expanded diff is an in-place maximize; stash save is a popover. — Inspection shouldn't block the checkout, and a stash save is reversible. (2026-12-13)
