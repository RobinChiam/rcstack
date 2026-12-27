# Distinguish inaccessible metadata from an absent installation

## Problem Statement

An inaccessible installation can be mistaken for a new installation during version checks.

## Non-Goals

Keep missing installations supported. Do not change update execution or options.

## Data Shapes & Interfaces

Only a missing metadata path can report no installed version. Treat permission and path lookup errors as invalid metadata.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/metadata-lookup-errors/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Assuming every failed lookup means absence can permit an unintended downgrade.

## Acceptance Criteria

1. An inaccessible path cannot produce an install plan.
2. A regular-file ancestor causes a lookup error.
3. A missing file retains the fresh installation result.

## Verification Plan

Use a non-directory parent as a portable negative control and compare a genuinely missing entry. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
