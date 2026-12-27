# Check each reviewer against the bound builder

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A matrix key and a selected reviewer each matched the bound capability model, while neither matched the other. The profile passed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Require one unambiguous matrix match per bound builder. Validate every reviewer slot against the actual model and the matched key. Preserve the effective fallback rule. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/review-matrix-bindings/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A matrix key and a selected reviewer each matched the bound capability model, while neither matched the other. The profile passed.
- Comparing only a matrix key to its reviewer assumes the loose alias matcher is transitive.

## Acceptance Criteria

1. Reject the demonstrated three-way alias in both profile mode and full source validation.
2. Exercise primary, Tier 1 primary and fallback options, a legitimate default-fallback builder and all shipped profiles.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the alias reproduction, a valid control and the nearest rejected boundary. Exercise primary, Tier 1 primary and fallback options, a legitimate default-fallback builder and all shipped profiles. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
