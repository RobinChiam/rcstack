# Explain the observed Git drift at the gate

## Problem Statement

An error message displays object placeholders instead of meaningful reasons for drift.

## Non-Goals

Do not change pass criteria, exit codes, state fields, current-head checks or receipt logic.

## Data Shapes & Interfaces

Display the reported code and detail for each drift in existing JSON reason strings and text output. Preserve a fallback if no detail was supplied.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/gate-drift-details/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A generic failure obscures whether the operator needs to inspect local changes, update evidence or reconcile a different branch.

## Acceptance Criteria

1. A simultaneous moved HEAD and dirty file display both codes and a readable explanation in JSON and text.
2. No object placeholder appears. A clean below-floor task reports only its existing assurance failure.

## Verification Plan

Change a real temporary Git target in two independent ways and compare both output modes with a clean low-assurance control. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
