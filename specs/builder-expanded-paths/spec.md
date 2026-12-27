# Validate expanded release paths before normalization

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A relative output from a directory containing a line break was truncated to a sibling path. A temporary unrelated installer was overwritten.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check fully expanded path components before line-oriented processing. Reject unsupported control characters in both the supplied and derived path, preserving ordinary spaces. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-expanded-paths/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- A relative output from a directory containing a line break was truncated to a sibling path. A temporary unrelated installer was overwritten.
- Validating the argument text alone misses invalid characters contributed by the working directory.

## Acceptance Criteria

1. An expanded newline path must fail before publication or honor the entire requested destination.
2. Keep explicit newlines rejected and verify both absolute and relative space-containing controls.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
