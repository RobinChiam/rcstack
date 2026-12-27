# Keep wildcard references out of literal path checks

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Question-mark globs are truncated into bogus literal references.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Recognize the complete glob before extracting literal references. Preserve checks on actual literal paths.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/reference-question-globs/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Question-mark globs are truncated into bogus literal references.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. A wildcard reference must not generate a truncated literal path.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
