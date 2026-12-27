# Compare equivalent runtime spellings before planning removal

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A trailing slash left all 26 owned links dangling after fixture removal. A directory link rejected by its ordinary spelling passed the preview with a trailing separator.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Resolve a consistent absolute directory identity before inspection while retaining the final-component link check. Validate ownership against that same identity before teardown. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/runtime-path-identity/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh` | Approved contract | security_builder |

## Failure Modes

- A trailing slash left all 26 owned links dangling after fixture removal. A directory link rejected by its ordinary spelling passed the preview with a trailing separator.
- A raw spelling comparison misidentifies links and can obscure a linked directory behind a trailing separator.

## Acceptance Criteria

1. The same root under equivalent spellings gives the same diagnostic and complete teardown plan. A linked root is refused in every spelling.
2. Exercise relative and absolute paths, trailing separators, no-touch previews and preserved unrelated links. Never silently delete a distribution after misclassifying all of its harness links.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
