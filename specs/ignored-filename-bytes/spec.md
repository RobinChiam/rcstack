# Keep tracked paths visible across decoding collisions

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An ignored filename with different raw bytes caused the verifier to overlook a tracked document.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Compare exact path bytes or fail closed on ambiguous encodings before applying ignore rules.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/ignored-filename-bytes/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- An ignored filename with different raw bytes caused the verifier to overlook a tracked document.
- A failed check must preserve files and avoid writing any runtime data.

## Acceptance Criteria

1. A tracked file remains subject to verification with or without its ignored neighbor.
2. The valid control retains its prior result.
3. Repeat the negative case with an alternative spelling and inspect the exact diagnostics.

## Verification Plan

Use the recorded positive and negative controls from the independent challenge. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
