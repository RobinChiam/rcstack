# Find edits that index marks hide from git status

## Problem Statement

`git status` trusts an index entry marked assume-unchanged or skip-worktree, and a configured file-system
monitor. An edited tracked file behind any of them was invisible, so the receipt was admitted although the
work tree differed from the commit that verification claims to cover.

## Non-Goals

- No refusal of a mark by itself: unmodified marked files and sparse checkouts stay acceptable.
- No change to `scripts/rc-state.mjs` or `scripts/rc-cli.mjs`, which have their own cleanliness checks.
- No inspection of marks inside a submodule's own index, and no judgment of ignore rules.

## Data Shapes & Interfaces

When git status is clean, the gate lists the index with its marks. Marked entries are copied to a private
temporary index without them, and git compares that index with the work tree. Each difference is a
`git_boundary` reason that names the file and the mark. The target's index is only read. No git call of the
gate consults a file-system monitor.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and spec | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs`, `specs/receipt-hidden-changes/**` | — | `security_builder` |

## Failure Modes

- A marked file has other content, mode, type or link target → `REJECTED`.
- A marked file is missing → accepted only for skip-worktree while sparse checkout is on, else `REJECTED`.
- The private index cannot be created or compared → `REJECTED`, never read as clean.

## Acceptance Criteria

- [ ] An edited assume-unchanged file and an edited skip-worktree file are each `REJECTED` by name.
- [ ] Unmodified marked files are `ADMITTED`, also with converted line endings or a new file time.
- [ ] Cone, pattern and sparse-index checkouts with absent files are `ADMITTED`.
- [ ] An edit hidden by a file-system monitor is `REJECTED`, and no monitor or index hook runs.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Behavioral: `node --test tests/rc-receipt.test.mjs tests/rc-cli.test.mjs tests/rc-state.test.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Hardened: links, modes, unusual names, deletions, hostile git settings and an unusable temporary directory.
