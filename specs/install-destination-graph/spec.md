# Reject impossible directory and link combinations in preflight

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A dry run reported success when a required directory doubled as a planned link, or when a file or dangling ancestor blocked directory creation.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check planned parent directories against required link and file leaves, and inspect existing ancestors before staging. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-destination-graph/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A dry run reported success when a required directory doubled as a planned link, or when a file or dangling ancestor blocked directory creation.
- Individual leaf checks do not account for another planned destination occupying an ancestor.

## Acceptance Criteria

1. Reject a CLI or skill link that must become a directory, and reject an unusable existing ancestor.
2. Valid nested directories and nonexistent ordinary parents still yield complete, read-only previews.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
