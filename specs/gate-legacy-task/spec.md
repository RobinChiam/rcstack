# Stop every gate mode at a task in the old layout

## Problem Statement

A task recorded by name only stops `rc-state.mjs` with `LEGACY_STATE`. `rcstack gate` passed that refusal on in
state mode, but `rcstack gate --receipt` never looked at task state and passed on the same branch, although the
old task may hold open findings. The message gave the exact command to inspect the task, not the one to close it.

## Non-Goals

- No option in the gate to choose a name, and no adoption or change of the old record.
- In receipt mode the receipt stays the evidence: an ordinary task of the repository does not decide there.
- No change to `adapters/rcstack.sh`: `status` already stops with the same message and a nonzero exit.

## Data Shapes & Interfaces

The `LEGACY_STATE` message adds a complete `close --expected-rev <rev>` command with the revision of the
committed record, and names `--abandon` for an unfinished task without printing it as part of the command.
When a receipt meets the floor, the gate asks `rc-state.mjs reconcile` about the selected runtime. It fails with
that script's message whenever it does not answer, for whatever reason: `LEGACY_STATE`, a path or runtime it
refuses, a record it cannot attribute, an unforeseen error or a killed child. `DETACHED_HEAD` is the one exception.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 gate and message | `scripts/rc-cli.mjs`, `scripts/rc-state.mjs`, `tests/rc-cli.test.mjs`, `tests/rc-state.test.mjs`, `specs/gate-legacy-task/**` | — | `security_builder` |

## Failure Modes

- The old task belongs to another repository → the message still says so, and the printed command cannot
  discard unfinished work as it stands.
- The record is damaged → the message shows `<N>` instead of a revision.
- A detached HEAD, as in CI, has no branch and so no such task → the receipt is judged alone.

## Acceptance Criteria

- [ ] With an old task on the branch, the gate exits nonzero in every mode and names the record.
- [ ] No refusal or crash of `rc-state.mjs` other than `DETACHED_HEAD` lets a receipt pass.
- [ ] The printed close command works as copied, and the gate is free again afterwards.
- [ ] No mode and no `status` output calls the branch idle or without a task.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-cli.test.mjs tests/rc-state.test.mjs tests/rc-receipt.test.mjs tests/install.test.mjs`
- Hardened: a damaged runtime and record, a detached HEAD, another branch and a name that needs quoting.
