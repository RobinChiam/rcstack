# Protect special files during profile recovery

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A named pipe was replaced by a regular file without a backup. The preview also proposed restoring it.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Allow an absent target or an existing regular nonlink only. Apply the same refusal in preview, before backup and immediately before publishing the validated staged profile. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/rollback-special-files/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh` | Approved contract | security_builder |

## Failure Modes

- A named pipe was replaced by a regular file without a backup. The preview also proposed restoring it.
- Rejecting just directories and links leaves other nonregular entries eligible for replacement.

## Acceptance Criteria

1. Both preview and execution reject the pipe and preserve its file type and location.
2. Keep restoration of a valid regular target, an absent target, existing static link refusal and invalid-backup rejection.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
