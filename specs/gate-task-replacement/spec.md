# Detect a replaced task during the active gate

## Problem Statement

The state gate can report success using a task that was closed and replaced before the last read. Identical reconciliation summaries can conceal a new blocker or a higher floor.

## Non-Goals

Preserve the protected state interface, genuine idle policy and explicit receipt checks. Do not acquire locks or alter the target while gating.

## Data Shapes & Interfaces

Confirm that the complete task used for the gate, including blockers, assurance floor, audit and degradation fields, stays stable across the closing live check. Compare the shared fields on each reconciliation. A missing or replaced record fails the gate and cannot report in_sync as true.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/gate-task-replacement/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Revisions are local to the task. The same recorded Git history can support distinct active tasks. A check of counters and commits alone misses a changed decision.

## Acceptance Criteria

1. An unchanged approved task passes. Closure, a changed revision and a replacement without approval fail.
2. A replacement with identical counters and an added blocker or raised floor fails even when reconcile alone cannot see the new field.
3. Retain rejection after a branch switch, a new commit or a working change during the first reconciliation.

## Verification Plan

Run actual close, reinitialization and transition commands after the first show in a disposable fixture. Check the call marker, initial and final controls, failure reason and in_sync flag. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
