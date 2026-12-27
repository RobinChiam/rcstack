# Recognize displaced versions in reviewer checks

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Moving a version across a single model word permitted self-review in a profile.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reject a reviewer with the same complete name and ordered version tokens even when only one name token is present.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/single-word-versions/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Moving a version across a single model word permitted self-review in a profile.
- A failed check must preserve files and avoid writing any runtime data.

## Acceptance Criteria

1. Zeta 9 and 9 Zeta cannot review each other. A different version remains available.
2. The valid control retains its prior result.
3. Repeat the negative case with an alternative spelling and inspect the exact diagnostics.

## Verification Plan

Use the recorded positive and negative controls from the independent challenge. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
