# Package the same tagged content independently of local preferences

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Process-local attribute settings omitted a tracked license and changed line endings. A different tar mode mask changed the digest for the same tag.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Isolate packaging from machine-specific Git conversion and archive settings. Define a deterministic mode mask and compare selected paths, bytes and file modes to the approved tagged inputs before emitting the installer. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-tagged-bytes/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- Process-local attribute settings omitted a tracked license and changed line endings. A different tar mode mask changed the digest for the same tag.
- Verifying only a materialized archive does not detect locally excluded optional files or transformed text.

## Acceptance Criteria

1. Identical tagged input yields matching bytes and modes across the differing local preferences.
2. Check tracked license selection, line endings, executable bits, package allowlist and exclusion of local root files.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
