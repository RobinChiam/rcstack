# Bind direct receipt admission to a coherent Git view

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Admission joined an earlier clean worktree with an audit that only became valid after an edit. Both stable endpoints failed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Recheck the selected Git revision and clean worktree after validating the bounded audit and before granting credit. Preserve the distinction between direct ancestor slices and the explicit current-head CLI gate. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-final-cleanliness/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `tests/rc-receipt.test.mjs`, `tests/rc-state.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Admission joined an earlier clean worktree with an audit that only became valid after an edit. Both stable endpoints failed.
- Checking Git only before the audit read can combine two individually invalid observations.

## Acceptance Criteria

1. Schedule a tracked edit immediately before the first valid audit arrives. The direct validator and state admission must fail.
2. Keep eligible clean ancestor slices admissible without integrated credit. Check untracked edits, changed HEAD and an unchanged positive control.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the dirty-race reproduction, a valid control and the nearest rejected boundary. Keep eligible clean ancestor slices admissible without integrated credit. Check untracked edits, changed HEAD and an unchanged positive control. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The final look compares `HEAD` before and after a clean status with the commit used for the first
checks. It runs for every receipt, with or without an audit. The commits are immutable, so nothing else
needs repeating. Any `HEAD` move during admission is refused, even to a descendant. No lock is taken on
the target: an edit made and undone between the two looks is outside this check. State admission uses
the same function under its own lock; its test starts the real state script from
`tests/rc-receipt.test.mjs`, so `tests/rc-state.test.mjs` is unchanged.
