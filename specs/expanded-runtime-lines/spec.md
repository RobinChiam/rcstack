# Reject unsupported characters after directory expansion

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A relative target expanded below a directory containing a newline lost its suffix, and dry-run inspected the wrong location for collisions.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reject newlines in each expanded absolute path before any line-oriented normalization or collision checks.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/expanded-runtime-lines/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A relative target expanded below a directory containing a newline lost its suffix, and dry-run inspected the wrong location for collisions.
- A failed check must preserve files and avoid writing any runtime data.

## Acceptance Criteria

1. Absolute and relative spellings with a newline both fail before changes.
2. The valid control retains its prior result.
3. Repeat the negative case with an alternative spelling and inspect the exact diagnostics.

## Verification Plan

Use the recorded positive and negative controls from the independent challenge. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
