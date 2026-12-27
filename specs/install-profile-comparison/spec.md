# Distinguish an unreadable file from a changed profile during synchronization

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An unreadable but identical profile triggered an overwrite plan because a comparison error was treated as a content difference. No files were promoted.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Perform a successful comparison before planning or making a replacement. Report comparison errors and stop before the live swap if the mandatory synchronization plan cannot be determined. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-profile-comparison/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- An unreadable but identical profile triggered an overwrite plan because a comparison error was treated as a content difference. No files were promoted.
- A nonzero comparison status can mean an I/O failure rather than different bytes.

## Acceptance Criteria

1. An unreadable existing profile yields an error with no overwrite action.
2. Identical profiles still avoid backups. Different readable profiles retain their expected backup and replacement plan.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
