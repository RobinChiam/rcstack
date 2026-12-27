# Check installed skill entries before following links

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A listed skill linked to a sibling outside the distribution satisfied the existence check and all eight diagnostic checks passed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Verify each owned skill directory and required skill document as real entries inside the selected distribution before opening or reporting link health. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/doctor-skill-targets/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh` | Approved contract | security_builder |

## Failure Modes

- A listed skill linked to a sibling outside the distribution satisfied the existence check and all eight diagnostic checks passed.
- A correct harness link string can still lead through a second link inside the distribution.

## Acceptance Criteria

1. A linked skill folder pointing at a valid external skill cannot pass doctor.
2. An intact read-only distribution passes. Check missing, dangling and misdirected harness links without editing them.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
