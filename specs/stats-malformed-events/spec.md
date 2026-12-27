# Validate telemetry rows before aggregating statistics

## Problem Statement

Malformed telemetry can inflate the floor hit rate, introduce invalid totals or prevent later valid events from appearing.

## Non-Goals

Do not rewrite historical logs or change the appender or telemetry schema. Preserve recorded degraded outcomes while excluding them from reviewer evidence.

## Data Shapes & Interfaces

Check the required event shape, types, counts, enums and timestamp before filters and counters. Warn once per malformed row with its line number, exclude it and continue. Keep existing JSON syntax diagnostics.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/stats-malformed-events/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Valid JSON is insufficient for typed aggregation. Applying only today's write policy to historical degraded records would also erase legitimate observations.

## Acceptance Criteria

1. Mixed valid and invalid events yield exactly the valid totals and a warning for each malformed row.
2. A malformed row cannot abort aggregation or introduce nonnumeric counts. No input file is changed.
3. A historical degraded row retains its recorded outcome, contributes no reviewer credit and is still checked for well-formed fields.

## Verification Plan

Use a mixed JSONL stream with twelve malformed records between two valid events, and a legacy degraded case. Assert counters, warnings, following rows and byte preservation. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
