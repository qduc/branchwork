# Git actions in 2.56.0

The [Git action tree](git-actions.json) contains **1,131 action leaves** and **164 documented top-level command names**, including four command aliases. The total consists of 1,067 command-line actions, including five top-level `git` options, and 64 operations within prompts, todo files, or standard-input protocols.

| Git command family | Command names | Action leaves |
| --- | ---: | ---: |
| Main porcelain | 44 | 458 |
| Ancillary manipulation | 12 | 115 |
| Ancillary inspection | 16 | 56 |
| Other SCM and email | 10 | 56 |
| Plumbing manipulation | 20 | 143 |
| Plumbing inspection | 25 | 211 |
| Repository transport | 5 | 14 |
| Internal helpers | 17 | 49 |
| Additional documented commands | 15 | 24 |
| Top-level `git` options | 0 | 5 |
| **Total** | **164** | **1,131** |

## What counts

Count one leaf for each documented operation or major mode that changes what Git selects, reads, writes, or reports. Mutating safeguards can define a mode when they materially change which updates Git accepts. For example, forcing a remote update and requiring an expected old ref value have separate leaves. Different Git commands can expose the same operation, so the count describes routes through the CLI.

The inventory collapses equivalent spellings and defaults within a command. It also omits independent modifiers such as verbosity and display formatting, along with combinations of those modifiers. Arguments such as paths, branches, object IDs, and URLs are placeholders. The count depends on this definition of a major mode.

The command list comes from the Git 2.56.0 section-1 manuals shipped by Homebrew, with categories from Git's own command list. It includes documented optional commands such as `svn` even when this build lacks the command, and individual integrations can require their own programs. Standalone tools such as `gitk`, `gitweb`, and `scalar`, source-only shell libraries, undocumented internal entry points, and user-installed commands and aliases are outside the inventory. [Git 2.56.0 command reference](https://git-scm.com/docs/git/2.56.0) · [Git help reference](https://git-scm.com/docs/git-help)

## Tree structure

The JSON has a `root` node for `git`, one `command` node per top-level command, and nested `group` nodes wherever a command branches. Each `action` leaf stores a display name and an invocation template in `syntax`. In-session actions also have an `input` field with the input channel and a representative line. Aliases use `aliasFor` and contribute zero leaves. Each command links to its manual. Invocation templates may require a particular repository state or surrounding input.

```text
git
└── reset
    ├── Reset to a commit
    │   ├── --soft
    │   ├── --mixed (default)
    │   ├── --mixed -N
    │   ├── --hard
    │   ├── --merge
    │   └── --keep
    └── Reset selected index content
        ├── <tree-ish> -- <pathspec>...
        └── --patch <tree-ish> -- <pathspec>...
```

Here `git reset` shares the mixed leaf. It uses `HEAD` when the commit is omitted. The path and patch forms update selected index content without moving HEAD. [Git reset reference](https://git-scm.com/docs/git-reset)

To list every action under a command or recalculate the total, run these from the repository root.

```sh
jq -r '.children[] | select(.kind == "command" and .name == "rebase") |
  .. | objects | select(.kind == "action") |
  .syntax + (if .input then " [" + .input.channel + "] " + .input.text else "" end)' \
  docs/git-actions.json

jq '[.. | objects | select(.kind == "action")] | length' docs/git-actions.json
```
