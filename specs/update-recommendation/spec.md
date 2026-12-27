# Keep update instructions on the inspected installation

## Problem Statement

The update hint can point users at a different installation from the one just checked.

## Non-Goals

Do not change update selection or installation effects.

## Data Shapes & Interfaces

Keep the selected home and runtime in the suggested update command whenever plain update would choose different destinations. Quote both arguments for Bash.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/update-recommendation/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

A bare update command can synchronize profiles in the wrong runtime.

## Acceptance Criteria

1. Inspection via the environment and explicit paths gives guidance for the inspected runtime.
2. Preserve spaces and shell punctuation in both paths.
3. Default-root guidance remains usable.

## Verification Plan

Compare the printed hint with explicit offline checks on two synthetic roots without executing a suggested command. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
