# Check model names across soft line breaks

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Soft-wrapping a bound model name in rule prose changed rejection to success.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Treat a soft wrap inside one paragraph as whitespace for model-name matching. Keep diagnostic locations and avoid joining unrelated sections. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/model-label-line-wrap/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Soft-wrapping a bound model name in rule prose changed rejection to success.
- Checking lines alone misses names rendered identically in a single paragraph.

## Acceptance Criteria

1. Wrapping a forbidden model name inside a single paragraph does not change rejection.
2. Keep valid capability names and distinct paragraph fragments valid. Verify the original line number remains actionable.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the soft-wrap reproduction, a valid control and the nearest rejected boundary. Keep valid capability names and distinct paragraph fragments valid. Verify the original line number remains actionable. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
