# Keep adverse same-head evidence effective

Tier 3 design, signed off in DEC-103 and implemented under DEC-109.

## Problem Statement

A later current-head slice with an open audit blocker was admitted but the original A2 approval still allowed shipping.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Record the need for re-audit separately from the prior integrated approval when adverse same-head slice evidence is admitted. Clear the hold only on a fresh full audit or changed head. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

The hold is the optional state field `slice_findings`: a JSON list of the admitted slice audits with
verdict `CHANGES_REQUESTED` whose head is the recorded head. It is absent when there is none, so other
records keep their bytes. While present, achieved assurance is at most `A1`, `AWAITING_REVIEW` and
`SHIPPED` stop with `OPEN_BLOCKERS`, and `show --json` adds one entry per audit to `blockers`, which
also fails `rcstack gate`. An approved slice with open Majors lowers `A3` to `A2`.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-adverse-slice/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A later current-head slice with an open audit blocker was admitted but the original A2 approval still allowed shipping.
- Treating slices as irrelevant to negative evidence preserves stale approval after a new blocker.

## Acceptance Criteria

1. Neither review nor shipping may succeed with unresolved adverse evidence at the current revision.
2. Ordinary and ancestor slices grant no new credit. A fresh independent approval over the full range can restore assurance.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the adverse_slice reproduction, a valid control and the nearest rejected boundary. Ordinary and ancestor slices grant no new credit. A fresh independent approval over the full range can restore assurance. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
