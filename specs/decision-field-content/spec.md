# Require meaningful values in every decision field

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Closing bold punctuation supplied the only nonempty characters for required decision fields, and the malformed decision passed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Recognize the label and closing markup separately from the field content. Validate a nonempty value for each supported label form without scanning the next field as content. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/decision-field-content/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Closing bold punctuation supplied the only nonempty characters for required decision fields, and the malformed decision passed.
- An optional bold marker followed by a non-space match can backtrack into the marker itself.

## Acceptance Criteria

1. Reject each individually empty field, including the currently accepted bold-label form.
2. All historical decisions pass unchanged. Check ordinary labels, whitespace-only content and duplicate decision IDs.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the empty-field reproduction, a valid control and the nearest rejected boundary. All historical decisions pass unchanged. Check ordinary labels, whitespace-only content and duplicate decision IDs. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
