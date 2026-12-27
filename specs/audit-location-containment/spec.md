# Require independent audit inputs outside the target tree

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An ignored audit named ..audit.json inside the repository earned A3 even though an ordinary in-tree audit was refused.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Test for a parent path component, including a separator when more components follow. Apply the containment rule to every lexical and physical root before and after opening the file. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/audit-location-containment/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- An ignored audit named ..audit.json inside the repository earned A3 even though an ordinary in-tree audit was refused.
- A two-dot prefix can also be part of a normal child filename.

## Acceptance Criteria

1. Reject both an ignored ..proof.json and a nested ..history/document.json within the target.
2. Accept an ordinary eligible audit in a true sibling directory without weakening current alias checks.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the inside reproduction, a valid control and the nearest rejected boundary. Accept an ordinary eligible audit in a true sibling directory without weakening current alias checks. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
