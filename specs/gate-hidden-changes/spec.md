# Refuse hidden edits in the state gate, reconcile and shipping

## Problem Statement

The receipt gate finds an edit that an index mark or a file-system monitor hides from `git status`. Task
state and the CLI gate still trusted `git status` alone. A tracked file edited after `git update-index
--assume-unchanged` therefore passed `rcstack gate` in state mode, was in sync for `reconcile`, and shipped.

## Non-Goals

- No second definition of a clean tree, and no change to what `scripts/rc-receipt.mjs` accepts.
- No refusal of a mark by itself: unmodified marked files and sparse checkouts stay acceptable.

## Data Shapes & Interfaces

`workTreeErrors(repo)`, exported by `scripts/rc-receipt.mjs`, returns the gate's own reasons why a work tree is
not clean, or an empty list. It judges the whole work tree that contains `repo` and says nothing about commits.
`reconcile` reports the reasons as `DIRTY_TREE` and counts them in `git.dirty_paths`. `AWAITING_REVIEW` and
`SHIPPED` are refused with `DIRTY_TREE`. The CLI gate asks again after a receipt was admitted. No status call
asks a file-system monitor.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 state and gate | `scripts/rc-state.mjs`, `scripts/rc-cli.mjs`, `tests/rc-state.test.mjs`, `tests/rc-cli.test.mjs`, `specs/gate-hidden-changes/**` | S2 | `security_builder` |
| S2 export | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs` | — | `security_builder` |

## Failure Modes

- The comparison cannot run → its reason counts as a change, so nothing passes.
- HEAD moves between the two looks at a clean tree → never reported as an uncommitted change.
- An edit is hidden after the receipt child finished → the recheck in the gate refuses it.

## Acceptance Criteria

- [ ] An edited assume-unchanged or skip-worktree file fails the gate in both modes, by name.
- [ ] The same edit is `DIRTY_TREE` in `reconcile` and stops review and shipping without a write.
- [ ] Unmodified marked files and cone, pattern and sparse-index checkouts pass.
- [ ] A monitor hides nothing, and its program is not started.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/rc-receipt.test.mjs tests/install.test.mjs`
- Hardened: a late hidden edit, an unusable temporary directory, a hostile monitor and a linked worktree.
