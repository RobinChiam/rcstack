# Keep catalog identity with an extra effort suffix

## Problem Statement

Adding an effort suffix to a numeric or effort-only model label can bypass its configured reviewer and exclusive role.

## Non-Goals

Preserve the shared matcher and admission code.

## Data Shapes & Interfaces

Compare recognized trailing effort variants to complete catalog labels in static lookup, including exclusive roles and reviewer conflicts. Retain ambiguity rejection.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/catalog-effort-lookup/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Removing every effort word before checking for a match can lose part of a catalog name.

## Acceptance Criteria

1. Suffixed model labels use the configured independent mapping.
2. Exclusive labels remain unavailable with effort suffixes.
3. Exact matches and ordinary effort controls remain safe.

## Verification Plan

Exercise numeric, effort-only and mixed catalog labels with both regular and exclusive assignments. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
