# Reserve a unique backup before profile synchronization

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A sync preview selected the name of an existing backup. The audit kept both files intact and did not run promotion.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Choose an unused backup name, reserve it exclusively and preserve rollback compatibility with the existing timestamp and optional numeric suffix grammar. Reject an occupied or substituted destination. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-backup-reservation/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A sync preview selected the name of an existing backup. The audit kept both files intact and did not run promotion.
- A timestamp at second resolution can collide with another recovery point.

## Acceptance Criteria

1. Under a fixed clock, the plan refuses the collision or selects an unused name.
2. No-op synchronization creates no backup. Confirm all pre-existing regular files, directories and links are preserved.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
