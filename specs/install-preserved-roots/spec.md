# Keep preserved data out of the replacement distribution

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

The dry run reported zero collisions when the replacement distribution contained source, harness home or data reached through a profile or runtime alias. No promotion was attempted.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reject a planned distribution equal to or containing the physical source, home, runtime or profiles. Resolve existing parents and verify the identities again before a swap. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-preserved-roots/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- The dry run reported zero collisions when the replacement distribution contained source, harness home or data reached through a profile or runtime alias. No promotion was attempted.
- Checking only whether the destination is below the source misses the opposite direction and aliases into the replacement.

## Acceptance Criteria

1. All four overlapping plans fail before staging, preserving the source and existing data.
2. A normal separate source and harness home still pass. Check identical paths, nested and sibling names and existing system aliases.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
