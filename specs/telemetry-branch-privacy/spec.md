# Keep absolute paths out of telemetry branch labels

## Problem Statement

The branch field permits an absolute path to be copied into local history.

## Non-Goals

Preserve the event schema, historical data and valid slash-separated branch names. Do not validate arbitrary Git naming conventions or echo a rejected local path.

## Data Shapes & Interfaces

Use a cross-field validation rule to refuse POSIX and Windows absolute paths in branch labels before append or preview. Preserve the structured error contract.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/telemetry-branch-privacy/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-log.mjs`, `tests/rc-log.test.mjs` | Policy | primary_builder |

## Failure Modes

A platform-specific check can miss paths originating on another machine. Blocking every slash would discard normal branch names.

## Acceptance Criteria

1. Reject absolute POSIX paths, drive-qualified absolute Windows paths and network locations in both output modes.
2. The error describes the field without echoing the supplied path. Prior bytes remain intact.
3. Accept ordinary single-name and nested branch labels without changing their contents.

## Verification Plan

Run the complete logger suite with synthetic cross-platform absolute and relative samples and inspect the unchanged log after each rejection. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
