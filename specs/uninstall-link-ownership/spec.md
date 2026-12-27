# Preserve links resolving outside the selected distribution

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A harness link containing a parent component was removed even though its target was outside the selected distribution. A second spelling of the same target was preserved.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check complete targets against owned paths using a path-aware policy and reject ambiguous escapes. Recheck the link itself before any removal. Preserve nonlinks and external targets. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/uninstall-link-ownership/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/rcstack.sh` | Approved contract | security_builder |

## Failure Modes

- A harness link containing a parent component was removed even though its target was outside the selected distribution. A second spelling of the same target was preserved.
- Matching the beginning of the raw link text does not establish where the path resolves.

## Acceptance Criteria

1. Both synthetic links to the same unrelated file survive preview and actual fixture cleanup.
2. Retain the intended owned links in the plan and remove them in a disposable copy. Preserve profiles and runtime under default removal.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
