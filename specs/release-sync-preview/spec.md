# Show synchronization effects in release previews

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

The rendered preview was identical with and without the profile synchronization flag. The execution path forwards that flag.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Generate the preview and the forwarded arguments from the same selection. State when shipped names may be replaced and custom profiles preserved. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/release-sync-preview/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/release-install.sh` | Approved contract | security_builder |

## Failure Modes

- The rendered preview was identical with and without the profile synchronization flag. The execution path forwards that flag.
- A byte-identical preview conceals the difference between preservation and an explicit synchronization request.

## Acceptance Criteria

1. A synchronization preview shows the flag and its effect. Ordinary preview makes no overwrite claim.
2. Keep both modes offline and mutation-free, with no temporary download directory or invocation of the local promoter.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
