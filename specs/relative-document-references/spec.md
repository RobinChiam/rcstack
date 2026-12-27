# Validate explicitly relative references to owned paths

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

The extractor ignored a missing owned reference with a leading current-directory component while recognizing the bare form.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Normalize a leading current-directory component for otherwise recognized owned references before extracting them. Preserve containment and ignore custom workspace names. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/relative-document-references/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- The extractor ignored a missing owned reference with a leading current-directory component while recognizing the bare form.
- Ignoring every dotted prefix treats two equivalent references differently.

## Acceptance Criteria

1. The two equivalent spellings yield the same owned paths and missing-path failure.
2. Preserve fenced example exclusion, custom root exclusions and legitimate relative references.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the dot-refs reproduction, a valid control and the nearest rejected boundary. Preserve fenced example exclusion, custom root exclusions and legitimate relative references. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
