# Check the actual owner of a CLI link before repointing

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A CLI link spelling that began with the distribution path but resolved outside it was accepted for repointing.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Require a validated installed target using complete path components and a checked parent. Reject escapes even when the lexical link text begins with the distribution path. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-cli-link-ownership/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A CLI link spelling that began with the distribution path but resolved outside it was accepted for repointing.
- A string prefix can include a later parent step that leads to a different tool.

## Acceptance Criteria

1. An unrelated target containing parent steps fails before any change.
2. An exact link remains idempotent. Keep the unrelated target and link intact after refusal.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
