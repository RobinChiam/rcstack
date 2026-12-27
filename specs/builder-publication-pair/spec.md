# Prevent partial or mixed release asset pairs

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Two overlapping builds succeeded but left a mismatched installer and archive. A separate failure on the second move replaced the prior archive and left a staged executable.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Serialize publication per destination, preflight the pair together, verify the installed pin against the actual output and restore the prior pair on a failed second step. Scope cleanup to owned files. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-publication-pair/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- Two overlapping builds succeeded but left a mismatched installer and archive. A separate failure on the second move replaced the prior archive and left a staged executable.
- Two independent atomic renames do not publish a consistent pair when publishers interleave.

## Acceptance Criteria

1. Concurrent builds must produce one coherent pair or reject the contending writer. A failed second move must preserve earlier assets.
2. Verify the digest after publication, force a second-step failure and check for leftover staged files. Never publish externally.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
