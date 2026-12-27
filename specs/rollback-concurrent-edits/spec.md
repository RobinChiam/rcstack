# Preserve a concurrent profile edit during recovery

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A normal edit after the pre-restore backup but before rename disappeared from both the live profile and its backups.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Preserve the displaced version or detect a conflict before replacement. Coordinate overlapping writers and define a recoverable fallback for platforms without an atomic exchange operation. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/rollback-concurrent-edits/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh` | Approved contract | security_builder |

## Failure Modes

- A normal edit after the pre-restore backup but before rename disappeared from both the live profile and its backups.
- An earlier backup and a final file-type check cannot detect a newer edit to the same target.

## Acceptance Criteria

1. Schedule a second save after backup. The edit must remain current or appear in a named recovery copy.
2. Confirm normal recovery, same-content handling, interrupted restoration, overlapping writers, backup ownership and read-only previews.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
