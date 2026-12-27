# Bind new state to the actual selected branch

Tier 3 design, signed off in DEC-103 and implemented under DEC-116.

## Problem Statement

An explicit different branch name initialized its task with the checked-out branch’s unrelated commit.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Enforce matching branch identity on initialization under lock. Preserve intentional detached naming and read-only inspection of a named branch. Refuse advancement with a non-ancestral base. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

Initialization is refused outright unless the branch is the checked-out one, first before the runtime
is created and again under the lock. On a detached HEAD `init` refuses with and without `--branch`, and
the message says to check the branch out first. This replaces the proposal's "intentional detached
naming" for `init`, and that part of criterion 2, because such a task records whatever commit is
checked out and cannot move until its branch is. `show`, `reconcile` and `close` still accept the name
of a branch that is not checked out. A transition is refused with `BASE_NOT_ANCESTOR` when the
recorded base is not in the history of HEAD, which also covers tasks that older versions misfiled.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-branch-selection/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- An explicit different branch name initialized its task with the checked-out branch’s unrelated commit.
- Treating the branch override as a display label allows an unrelated revision to become authoritative.

## Acceptance Criteria

1. Never create a named task with the wrong revision. Reject a non-ancestral base before mutation.
2. Normal checked-out initialization, detached naming and named inspection retain their documented behavior.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the wrong_branch reproduction, a valid control and the nearest rejected boundary. Normal checked-out initialization, detached naming and named inspection retain their documented behavior. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
