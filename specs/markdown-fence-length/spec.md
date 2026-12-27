# Respect opening fence length and type in document scans

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A shorter nested fence ended an example early and exposed a false section heading and reference.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Track the opening delimiter and minimum closing length consistently across the section and reference scanners. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/markdown-fence-length/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A shorter nested fence ended an example early and exposed a false section heading and reference.
- Toggling inside-code state on any fence treats nested sample code as live instructions.

## Acceptance Criteria

1. The nested example contributes neither a heading nor a path reference.
2. Visible headings on either side remain recognized. Exercise both fence characters, longer closers and unclosed samples.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the fence reproduction, a valid control and the nearest rejected boundary. Visible headings on either side remain recognized. Exercise both fence characters, longer closers and unclosed samples. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
