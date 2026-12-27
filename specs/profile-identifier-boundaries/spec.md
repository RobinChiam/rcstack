# Detect embedded provider identifiers in profile options

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A synthetic UUID was rejected alone but accepted after an underscore prefix.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Refuse a complete identifier wherever it stands, without a boundary on either side: a prefix may end in a hexadecimal letter, as in "node". Inspect relevant option values and keys consistently. Use synthetic tokens in tests. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/profile-identifier-boundaries/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A synthetic UUID was rejected alone but accepted after an underscore prefix.
- A word boundary treats underscore as part of a word and misses the embedded identifier.

## Acceptance Criteria

1. Reject the same synthetic identifier after underscore and punctuation prefixes, including nested options.
2. Preserve ordinary portable aliases, digit-bearing model names and unrelated hexadecimal fragments.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the provider-id reproduction, a valid control and the nearest rejected boundary. Preserve ordinary portable aliases, digit-bearing model names and unrelated hexadecimal fragments. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
