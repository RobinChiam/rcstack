# Compare explicit version components when matching authors

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Two different multi-component version names were treated as the same author, admitting inconsistent audit evidence at A3.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check explicit version boundaries for positive author matches while keeping uncertainty conservative for reviewer exclusions.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-roster-version/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Two different multi-component version names were treated as the same author, admitting inconsistent audit evidence at A3.
- A failed check must preserve files and avoid writing any runtime data.

## Acceptance Criteria

1. Distinct 1.21 and 12.1 author labels fail roster equality in both receipt and gate modes.
2. The valid control retains its prior result.
3. Repeat the negative case with an alternative spelling and inspect the exact diagnostics.

## Verification Plan

Use the recorded positive and negative controls from the independent challenge. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
