# Reject dot segments in release repository names

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

The builder accepted an owner and repository containing a parent component, generating a URL that no longer identifies the specified repository.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate the owner and repository components individually and exclude the dot and parent pseudo-components before constructing release URLs. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-repository-slug/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- The builder accepted an owner and repository containing a parent component, generating a URL that no longer identifies the specified repository.
- Matching only the character alphabet permits path segments that change meaning under URL normalization.

## Acceptance Criteria

1. Reject dot or parent owner and repository components without generating a package.
2. Retain hyphenated and dotted ordinary names, normal custom repository links and the pinned HTTPS origin.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
