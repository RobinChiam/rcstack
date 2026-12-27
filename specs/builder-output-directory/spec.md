# Keep the checked release destination stable

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A directory link changed between preflight and publication. Both generated assets appeared inside a synthetic source even though the same static destination was refused.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Resolve the destination once, verify the same directory identity before publishing and keep all output operations anchored to the checked location. Fail on an observed change. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-output-directory/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- A directory link changed between preflight and publication. Both generated assets appeared inside a synthetic source even though the same static destination was refused.
- Reusing a mutable path by name can redirect writes after the original safety check.

## Acceptance Criteria

1. Changing the directory alias after the build begins must not move either generated asset into source.
2. Check an ordinary path, an existing alias to the intended output, a renamed parent and a static source overlap.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
