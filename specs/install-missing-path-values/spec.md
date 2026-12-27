# Reject ambiguous installer directory arguments

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An empty runtime flag fell back to the default home. A second preview flag was consumed as a path while a separate leading preview kept the test safe.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reject empty directory arguments and missing values followed by another option before deriving defaults. Keep an explicit relative path spelling for unusual literal names. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-missing-path-values/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- An empty runtime flag fell back to the default home. A second preview flag was consumed as a path while a separate leading preview kept the test safe.
- Consuming an option as a path can change which mode will run. A real activation was never exercised.

## Acceptance Criteria

1. Both malformed inputs return a usage error in a command with an independently supplied leading dry-run.
2. Separated and equals forms with real directories succeed. Preserve the explicit release-commit checks.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
