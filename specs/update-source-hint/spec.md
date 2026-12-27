# Keep the selected repository in update instructions

## Problem Statement

The update check can advertise a release from one source and recommend updating from another.

## Non-Goals

Do not change download, installation or version policies.

## Data Shapes & Interfaces

Include the selected nondefault repository in the suggested update command alongside required directory options.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/update-source-hint/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Dropping the explicit source selects the default repository on the next invocation.

## Acceptance Criteria

1. An explicit alternate source appears with both path flags in the suggestion.
2. Both option spellings work.
3. The default source preserves the simple command.

## Verification Plan

Compare two local release documents with update --check without executing the recommendation. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
