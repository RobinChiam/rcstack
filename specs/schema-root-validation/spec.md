# Reject invalid schema roots before checking dependent documents

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A null telemetry schema skipped playbook alignment and passed slice 2. A null profile schema printed a pass before a later internal error.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Distinguish a successful parse from a usable schema object. Require a supported root, emit a failed schema diagnostic and skip only checks whose prerequisite already failed. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/schema-root-validation/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A null telemetry schema skipped playbook alignment and passed slice 2. A null profile schema printed a pass before a later internal error.
- Testing the truthiness of a parsed value can silently omit mandatory validation.

## Acceptance Criteria

1. Null telemetry and profile schemas both fail before use and neither receives a success label.
2. Valid schemas keep all checks. An empty object, malformed JSON and an invalid keyword produce specific errors without an internal exception.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the null and bad-schema-shape reproduction, a valid control and the nearest rejected boundary. Valid schemas keep all checks. An empty object, malformed JSON and an invalid keyword produce specific errors without an internal exception. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
