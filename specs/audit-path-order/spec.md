# Do not collapse a link followed by a parent component before validation

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Path normalization selected an approving record even though opening the supplied name selected a record requesting changes.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check supplied path components in filesystem traversal order. Reject an untrusted link before interpreting a later parent step. Open and recheck the same bounded regular file. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/audit-path-order/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Path normalization selected an approving record even though opening the supplied name selected a record requesting changes.
- Lexically collapsing link and parent components first can silently select a different verdict.

## Acceptance Criteria

1. Reject the linked spelling before reading an alternative record. Reversing the two verdicts must also fail.
2. Ordinary relative and absolute paths, trusted system aliases and existing size limits still behave consistently.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the link-parent reproduction, a valid control and the nearest rejected boundary. Ordinary relative and absolute paths, trusted system aliases and existing size limits still behave consistently. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
