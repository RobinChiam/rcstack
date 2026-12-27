# Read the full active task when reporting route details

## Problem Statement

The installed dashboard promises the current task's profile, playbook, tier and assurance floor, but it reads them from a summary that does not contain them.

## Non-Goals

Do not modify the state writer, state schema or gate. Keep offline defaults and preserve no-state and drift reporting. Do not display the private goal or receipt contents.

## Data Shapes & Interfaces

Use the existing read-only show command for active task details. Before displaying fields, check that the task identity and revision agree with reconciliation. Report failure for inconsistent or missing details and keep the idle path lightweight.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/status-active-route/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Displaying data from an unrelated task after a concurrent change would mislead the operator. A read failure must not print a healthy or undefined route.

## Acceptance Criteria

1. An idle repository reports no active task. An active research task reports its real route, T2 tier and deliberately raised A3 floor.
2. A dirty target still prints the correct details and an explicit drift indicator without changing state.
3. Missing or mismatched details fail clearly. Never print private goals, receipts or raw state.

## Verification Plan

Initialize a synthetic committed task with a nondefault profile and floor. Compare clean, dirty, missing and inconsistent snapshots under an isolated home. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
