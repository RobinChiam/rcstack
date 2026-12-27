# Report failed profile comparisons

## Problem Statement

Callers can receive a successful result when no valid profile comparison completed.

## Non-Goals

Preserve unified output for changes, the no-drift message for identical files and both profile files. No new executable dependencies.

## Data Shapes & Interfaces

A successful comparison with or without differences returns 0. Report inspection failures as an error and exit 1 while preserving diagnostics.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/profile-comparison-errors/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Treating every nonzero exit as normal drift can hide a read failure. Treating every nonzero exit as an error would break ordinary diffs.

## Acceptance Criteria

1. Equal input reports no drift. A changed readable profile emits the unified diff with exit 0.
2. A comparison failure returns 1 and retains its diagnostic.
3. The profile bytes remain unchanged.

## Verification Plan

Use readable equal and changed inputs and a local deterministic comparison error. Confirm diagnostics and file preservation. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
