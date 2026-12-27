# Keep state recovery inside the shadow repository

Tier 3 design, signed off in DEC-103 and implemented under DEC-113.

## Problem Statement

A redirected state parent can move or overwrite a target note before Git rejects the transition.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate every owned state-directory component and the leaf before synchronization, recovery, rollback, write and close. Recheck the destination while holding the lock and before publishing. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

The writer refuses with `STATE_PATH_INVALID`, naming the component, when `state/`, the repository
directory or the state file is a link or not the expected kind of object. Intentional local links
below the runtime root are refused too. The runtime root itself may be a link, because the shadow
repository is found and used through the same path. The check runs once the lock is held, before
recovery, and again wherever lock ownership is checked: before a write, rename, commit, rollback or
removal. Readers use only the shadow history and are unaffected.

Recovery reads the working file only after checking the path and then the opened object, without
following a link or waiting. Every git call takes time, so the path is checked again after it, directly
before a rename or a new directory. Node offers no file calls relative to an open directory. A swap
between that last check and the one system call after it therefore stays possible.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-recovery-paths/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A redirected state parent can move or overwrite a target note before Git rejects the transition.
- A leaf-only check permits a directory link to redirect earlier recovery operations.

## Acceptance Criteria

1. Reject the linked parent on init and transition before creating an orphan or changing any target bytes.
2. Real directories still support crash recovery and rollback. Compare the target file, index and shadow tree before and after rejection.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the symlink_parent and redirected_transition reproduction, a valid control and the nearest rejected boundary. Real directories still support crash recovery and rollback. Compare the target file, index and shadow tree before and after rejection. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
