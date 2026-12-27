# Preserve earlier recovery copies

Tier 3 design, signed off in DEC-103 and implemented under DEC-118.

## Problem Statement

Recovering another uncommitted state file silently replaced the prior orphan copy.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Choose an unused orphan name without replacing an existing file. Retain the historical first-choice name when available. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

The first copy is still `<file>.orphan`. Later ones are `<file>.orphan.1`, `<file>.orphan.2` and so on:
the first name at which nothing exists, not even a dangling link. The note names the copy that was made.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-orphan-preservation/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- Recovering another uncommitted state file silently replaced the prior orphan copy.
- A single fixed backup name loses the first recovery copy.

## Acceptance Criteria

1. A second recovery preserves both original sets of bytes or fails before touching either.
2. An ordinary first recovery still creates one inspectable orphan and a valid committed task.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the orphan_preservation reproduction, a valid control and the nearest rejected boundary. An ordinary first recovery still creates one inspectable orphan and a valid committed task. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
