# Preserve literal text that matches the empty-section marker

Tier 3 design, signed off in DEC-103 and implemented under DEC-119.

## Problem Statement

A literal _None._ as goal or next step round-tripped as an empty string.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reserve or escape the empty-section marker at the input boundary. Keep the reader compatible with prior empty sections. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

The exact text `_None._`, after whitespace is collapsed, is refused for `--goal` and `--next` with a
`USAGE` error before anything is read or written. The file format and its reader are unchanged. Longer
text that contains the marker, and a blocker with that text, are kept.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-empty-marker/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A literal _None._ as goal or next step round-tripped as an empty string.
- Mapping arbitrary input directly to a reserved marker loses text on the next read.

## Acceptance Criteria

1. A literal marker round-trips or returns a usage error before mutation.
2. Existing empty sections remain empty and an ordinary blocker with the same text is preserved.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the placeholder reproduction, a valid control and the nearest rejected boundary. Existing empty sections remain empty and an ordinary blocker with the same text is preserved. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
