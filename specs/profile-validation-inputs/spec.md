# Refuse linked and nonregular profiles during validation

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Profile validation accepted a linked YAML rejected by diff and doctor. A named pipe blocked until an external timeout.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Apply the documented regular nonlink rule to explicit and implicit validation before reading any bytes. Open safely and verify the descriptor at the direct validator where shared. Preserve legitimate platform aliases. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/profile-validation-inputs/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Profile validation accepted a linked YAML rejected by diff and doctor. A named pipe blocked until an external timeout.
- A path that exists can be a link or a stream. A later direct read can follow a substituted entry.

## Acceptance Criteria

1. Both validation modes reject a linked profile and a writerless FIFO immediately.
2. Keep valid consolidated and legacy profiles usable, ensure no path mutation and repeat a replacement-at-open fixture.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
