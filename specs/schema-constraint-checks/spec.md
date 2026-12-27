# Validate schema keyword types and resolved targets

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A string in place of a boolean uniqueness rule silently permitted duplicates. A reference into an unchecked annotation reached an unsupported rule.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate assertion types and traverse the actual targets of supported local references. Detect cycles explicitly and keep annotations inert unless referenced as schemas. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/schema-constraint-checks/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A string in place of a boolean uniqueness rule silently permitted duplicates. A reference into an unchecked annotation reached an unsupported rule.
- Checking only keyword names on ordinary schema branches leaves malformed and indirectly referenced assertions unchecked.

## Acceptance Criteria

1. A nonboolean uniqueness keyword and any reachable unsupported assertion cause an actionable error.
2. Valid local references and the shipped schemas continue to pass. Exercise cyclic and missing targets and allow benign annotations.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the weak-keyword and ref-keyword reproduction, a valid control and the nearest rejected boundary. Valid local references and the shipped schemas continue to pass. Exercise cyclic and missing targets and allow benign annotations. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
