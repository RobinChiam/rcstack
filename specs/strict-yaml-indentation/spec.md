# Require literal spaces for YAML indentation

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Two nonbreaking spaces were accepted as structural indentation in the strict YAML subset.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Count literal ASCII spaces at indentation boundaries and reject unsupported leading whitespace with a line diagnostic. Do not rewrite quoted content. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/strict-yaml-indentation/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Two nonbreaking spaces were accepted as structural indentation in the strict YAML subset.
- General Unicode whitespace tests hide visually ambiguous indentation.

## Acceptance Criteria

1. Reject nonbreaking whitespace at a mapping or sequence indentation boundary.
2. Keep valid two-space mappings, sequences and quoted Unicode values. Continue rejecting tabs and odd indentation.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the yaml-indent reproduction, a valid control and the nearest rejected boundary. Keep valid two-space mappings, sequences and quoted Unicode values. Continue rejecting tabs and odd indentation. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
