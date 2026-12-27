# Reject inconsistent active task reads at the gate

## Problem Statement

Automation can receive PASS using drift from one branch and assurance from another, even when both fail in isolation.

## Non-Goals

Leave the state writer, state format, idle-state policy, explicit receipt path and task lifecycle intact. No lock on a target checkout.

## Data Shapes & Interfaces

For active tasks, match the identity and revision of the shown state to reconciliation and recheck the live Git view after reading state. Treat changes and read failures as a failed gate. Keep the JSON fields and report in_sync as false when the reads disagree.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/gate-state-snapshot/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A branch switch can retain the same commit and counter. An intervening commit can leave the shadow revision unchanged. Neither recorded head nor revision is a complete consistency check on its own.

## Acceptance Criteria

1. A stable reviewed task passes. A blocked or stale task fails alone and cannot pass by switching branches between reads.
2. An intervening commit or new working change cannot leave in_sync true.
3. The command fails if the active state disappears or changes during inspection. Genuine idle behavior is unchanged.

## Verification Plan

Run real disposable target and shadow repositories with a synchronous scheduling hook after the first reconciliation. Check the scheduling marker and both static controls. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
