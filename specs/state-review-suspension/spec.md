# Retain review restrictions through a suspension

Tier 3 design, signed off in DEC-103 and implemented under DEC-111.

## Problem Statement

Suspending a task in review let an evidence change go through on resume despite direct rejection.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

When suspended from review, apply the same restrictions to in-place and resume changes as in review. Define recovery through execution for changed work before re-verification. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

`BLOCKED` entered from `AWAITING_REVIEW` returns there, or goes to `EXECUTING` as review itself may.
Receipt admission, degradation and tier escalation are refused in place and on the return to review.
The way back from `EXECUTING` leads through `VERIFYING` and `AUDITING`. Other phases gain no exit.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-review-suspension/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- Suspending a task in review let an evidence change go through on resume despite direct rejection.
- Checking only the literal current phase drops the restrictions while suspended.

## Acceptance Criteria

1. An attempted evidence change during or on return from suspension must be rejected without advancing the review revision.
2. An unchanged task can still resume its previous phase. Provide a tested route to execution after drift so the task cannot get stranded.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the blocked_review reproduction, a valid control and the nearest rejected boundary. An unchanged task can still resume its previous phase. Provide a tested route to execution after drift so the task cannot get stranded. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
