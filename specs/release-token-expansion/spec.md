# Preserve literal repository names in the release URL

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An accepted repository name containing a template marker can silently change during rendering.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Replace template fields in one pass over the original template and verify the rendered URL before publication.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/release-token-expansion/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- An accepted repository name containing a template marker can silently change during rendering.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. An accepted repository name must round-trip unchanged.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
