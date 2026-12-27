# Reject lossy numeric command and finding counts

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A nonzero fractional value was rounded to zero by the JSON reader and accepted as a successful command or zero blockers.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate the original numeric tokens for integer semantics before conversion can erase a fractional part. Preserve the 11 fields and scope this to the command and evidence counts. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-count-precision/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- A nonzero fractional value was rounded to zero by the JSON reader and accepted as a successful command or zero blockers.
- Checking only the parsed JavaScript number cannot distinguish underflow from an actual zero.

## Acceptance Criteria

1. Reject underflowing nonzero input in the command code and audit counts. A literal zero stays valid.
2. Test exponent notation, integer boundaries, quoted tokens in ordinary string fields and alternating file and stdin modes.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the num reproduction, a valid control and the nearest rejected boundary. Test exponent notation, integer boundaries, quoted tokens in ordinary string fields and alternating file and stdin modes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The check applies to every number in the JSON text, not only the three count fields: `schema_version` is
the only other one, and a rounded value is wrong there too. Exact noncanonical spellings (`2.0`, `1e2`)
stay valid. Numbers that no rounding hides keep their existing messages.
