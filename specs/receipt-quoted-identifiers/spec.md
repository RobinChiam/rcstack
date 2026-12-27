# Enforce the documented quoted receipt identifiers

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Bare alphanumeric commit identifiers passed the YAML receipt parser despite the quoting requirement.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check the scalar form for the two receipt SHA fields before YAML parsing removes representation details, or pin a compatible contract amendment before changing enforcement. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-quoted-identifiers/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Bare alphanumeric commit identifiers passed the YAML receipt parser despite the quoting requirement.
- Checking the parsed value alone makes acceptance depend on whether an identifier happens to look numeric.

## Acceptance Criteria

1. Decide the same outcome for bare hexadecimal strings whether their contents are alphabetic or numeric.
2. Keep quoted identifiers valid, reject malformed scalar forms and test JSON receipt parity. No change in recorded assurance is implied by this formatting issue.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the unquoted reproduction, a valid control and the nearest rejected boundary. Keep quoted identifiers valid, reject malformed scalar forms and test JSON receipt parity. No change in recorded assurance is implied by this formatting issue. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The two fields are matched in the source text after parsing succeeds. A bare number keeps its existing
path through the schema check, which gives the same message. Scalars the strict YAML subset already
refuses, such as single quotes or an unclosed quote, keep that parser's message.
