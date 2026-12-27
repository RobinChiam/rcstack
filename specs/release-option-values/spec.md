# Keep the release preview flag distinct from directory values

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A missing runtime path consumed the preview flag and called a mock download command. No network, extraction or promotion occurred.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate directory arguments before consuming them. Reject empty values and a following option in the separate-value form. Preserve no-side-effect previews on every path. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/release-option-values/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/release-install.sh` | Approved contract | security_builder |

## Failure Modes

- A missing runtime path consumed the preview flag and called a mock download command. No network, extraction or promotion occurred.
- Parsing the following option as a path changes the execution mode.

## Acceptance Criteria

1. Malformed directory arguments stop before download or workspace creation. A valid dry run never calls the downloader.
2. Use local rendered templates, a fail-only downloader and an empty archive. Check both home options and explicit literal names.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
