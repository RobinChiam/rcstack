# Reject nonexistent dates in statistics filters

## Problem Statement

An impossible calendar date silently moves the start of a report.

## Non-Goals

Leave relative day and hour forms, aggregation and the event schema unchanged.

## Data Shapes & Interfaces

Check date-only cutoffs against their UTC calendar representation. Preserve the inclusive start-of-day rule, the existing format and the invalid-flag exit code.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/stats-calendar-cutoff/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A February date can become a March date and silently exclude valid events.

## Acceptance Criteria

1. Reject invalid leap days and month boundaries with a clear error and exit 1.
2. A real leap-day cutoff includes midnight and excludes the preceding second.
3. Relative hours and days still parse successfully.

## Verification Plan

Use a three-event fixture spanning a leap day and exercise separated and equals-form arguments. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
