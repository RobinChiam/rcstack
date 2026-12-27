# Compare the ordered headings as distinct entries

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

One combined heading passed as two required sections because validation compared joined strings.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Compare arrays by count and exact position. Reserve joining for diagnostics only. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/section-heading-boundaries/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- One combined heading passed as two required sections because validation compared joined strings.
- A list delimiter can occur inside a legitimate Markdown heading.

## Acceptance Criteria

1. Reject a single combined heading, swapped headings and missing headings.
2. Accept the existing canonical templates and ignore subheadings that are outside the required heading level.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the heading reproduction, a valid control and the nearest rejected boundary. Accept the existing canonical templates and ignore subheadings that are outside the required heading level. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
