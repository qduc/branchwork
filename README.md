# Branchwork

A lightweight prototype of a standalone Git Log and Commit window. The UI runs in your browser. A local Rust process talks to your installed Git. All operations act on the repository you pass at launch.

## Try the sample

Install Git. From the extracted folder, create the sample repository with Python 3:

    python3 demo.py atlas

On x86-64 Linux, use the included binary:

    chmod +x branchwork-linux-x64
    ./branchwork-linux-x64 atlas

On another platform, install stable Rust and run:

    cargo run --release -- atlas

Open the local address printed in the terminal. Stop the server with Ctrl+C. To open another repository, restart it with that repository’s path in place of atlas. Use a disposable clone for your first trial. Staging and committing update the real index and history, and Git uses the repository’s configured identity and hooks.

## Three things to try

1. Filter the Log by branch. Select a commit, open a changed file, then press Escape to return to the same spot.
2. Switch to Local Changes. Find a file with two separate changes and stage just one hunk.
3. Review the staged changes, enter a commit message and commit. The other hunk should still be in Local Changes. Find your new commit in the Log.

The local server binds to loopback by default. Right-click a commit or branch to inspect or change it. If an operation conflicts, open the same checkout in your IDE and finish the operation there. Branchwork refreshes when you return.

The Log shows up to 500 commits per branch selection. This build supports UTF-8 text-hunk staging. Binary edits, mode-only changes and conflicts are best handled in Git. A commit includes everything already staged, including changes staged before opening Branchwork.

## History filters and context menus

Select a branch and combine an author name or email, a repository-relative file or directory, an inclusive UTC commit-date range, and a merge filter. Press Apply. The text box searches the subject, author, hash, and refs of up to 500 matching commits.

Right-click a commit or branch, or focus it and press Shift+F10. Compare it with HEAD, select the first of two revisions to compare, copy the hash or name, or create a branch at that point. The commit menu can filter by author. The branch menu can show its history or switch to an existing local branch. Creating a branch leaves your checkout in place. Switching uses Git’s working-tree safeguards.

See ACTIONS.md for the JetBrains menu comparison, supported operations, and remaining gaps. Branchwork uses Git 2.38 or newer for its rebase options.
