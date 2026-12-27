# Reject malformed participant lists before comparing entries

## Problem Statement

A malformed participant list can interrupt an entire statistics report.

## Non-Goals

Do not change the shared schema validator, the writer or the contract for historical rows.

## Data Shapes & Interfaces

Reject non-string participants before schema equality checks in statistics. Keep schema validation for every remaining row and preserve per-line diagnostics.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/statistics-row-shapes/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Comparing nested values before checking participant types can interrupt the report.

## Acceptance Criteria

1. Malformed participant rows are counted once each.
2. Later valid events still contribute.
3. No writes occur during inspection.

## Verification Plan

Use a bounded three-row example and check the warning, totals and unchanged log bytes. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
