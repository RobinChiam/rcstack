# Require exact path identity for the complete receipt diff

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Different Git filename byte sequences became the same Unicode string. A one-path receipt covered a two-path diff and passed a one-path allowlist.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Decode the NUL-delimited Git diff without replacement. Reject unrepresentable byte strings before set construction, with a clear path-encoding diagnostic. Preserve valid Unicode literally. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-filename-bytes/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Different Git filename byte sequences became the same Unicode string. A one-path receipt covered a two-path diff and passed a one-path allowlist.
- Deduplicating after lossy conversion can hide a changed path.

## Acceptance Criteria

1. Reject an invalid byte by itself and alongside a valid filename containing the replacement character.
2. A valid replacement-character filename remains admissible on its own. Keep spaces, Unicode normalization variants and literal backslashes distinct.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the lossy-name reproduction, a valid control and the nearest rejected boundary. A valid replacement-character filename remains admissible on its own. Keep spaces, Unicode normalization variants and literal backslashes distinct. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
