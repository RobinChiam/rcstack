# Require unambiguous JSON receipt fields

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A JSON receipt with two different exit codes was admitted when the last code was zero. Reversing the fields produced rejection.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Apply the duplicate-key check already used for audit JSON to valid JSON receipts before interpreting the fields, including escaped key spellings. Preserve the strict YAML route. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-duplicate-keys/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- A JSON receipt with two different exit codes was admitted when the last code was zero. Reversing the fields produced rejection.
- Keeping the last value silently discards contradictory command evidence.

## Acceptance Criteria

1. Both orders of conflicting exit codes or counts fail from a file and from stdin.
2. Unambiguous JSON and YAML, punctuation in string contents and ordinary audit files retain existing outcomes.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the duplicate reproduction, a valid control and the nearest rejected boundary. Unambiguous JSON and YAML, punctuation in string contents and ordinary audit files retain existing outcomes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
