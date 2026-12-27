# Use the same file for separator inspection and append

## Problem Statement

Separator repair can use the old log's last byte after the pathname has begun naming a different log.

## Non-Goals

Preserve regular-file and final-link protections, short-write detection and append-only history. Do not add a lock protocol or guarantee ordering across independent writers.

## Data Shapes & Interfaces

Derive the tail and perform the write on one opened, verified regular file. Preserve no-follow and append semantics. Keep one write per event, including any separator. A failure must close the descriptor. If a previously observed tail byte disappears, fail before writing. Opening the regular log requires both read and write access.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-file-rotation/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

Using the old file's size or last byte can corrupt the replacement. A rotation after opening may still send the row to the already-open log.

## Acceptance Criteria

1. Rotation before opening the append destination leaves the prior file intact and produces exactly two parseable rows in the replacement for either initial newline state.
2. Static missing, empty and unterminated files remain supported. Preserve symlink rejection and avoid blocking on nonregular entries.
3. A partial write still reports failure with the correct byte counts. If the existing log shrinks during inspection, a missing last byte must not cause two records to join.

## Verification Plan

Use a controlled rename immediately before the append open in each direction, rerun the real rotation fixture, and run the complete logger suite. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
