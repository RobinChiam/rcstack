# Keep malformed allowed-path input inside the rejection contract

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An invalid glob made the exported evaluator throw while the CLI returned a structured rejection.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Return a boundary failure when glob compilation fails. Validate before matching, keep the existing CLI usage diagnostic and never broaden a malformed allowlist. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-glob-errors/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- An invalid glob made the exported evaluator throw while the CLI returned a structured rejection.
- Throwing from the shared evaluator bypasses the rejection object expected by callers.

## Acceptance Criteria

1. An invalid absolute glob returns REJECTED with an actionable reason and no credit.
2. Valid mismatched globs remain rejected. Matching scope and the existing CLI argument validation retain their current behavior.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the bad-glob-api reproduction, a valid control and the nearest rejected boundary. Valid mismatched globs remain rejected. Matching scope and the existing CLI argument validation retain their current behavior. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

`gitBoundary` checks the list before any matching. Every invalid glob is named, and a list with one
invalid glob fails even when the valid globs alone would cover the change. A value that is neither null
nor a list, such as an empty string, is refused instead of being read as "no limit".
