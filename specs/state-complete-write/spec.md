# Publish only complete state records

Tier 3 design, signed off in DEC-103 and implemented under DEC-106.

## Problem Statement

A short write silently removed a blocker and allowed review.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Require the complete UTF-8 payload before rename. Abort on zero progress or error and remove the incomplete temporary file.

A short write that makes progress is continued from the next byte. A failure is `WRITE_FAILED`, exit 1, naming the record.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-complete-write/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A short write silently removed a blocker and allowed review.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. A truncated write cannot clear an open blocker or permit review.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
