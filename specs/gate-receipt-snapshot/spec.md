# Check the live receipt target again before reporting success

## Problem Statement

The gate can combine the clean status of one checkout and the commit of a later dirty checkout. Neither snapshot qualifies on its own.

## Non-Goals

Preserve standalone slice admission, receipt schema and contributor checks. No lock on the user's checkout and no claim of protection against edits after the decision.

## Data Shapes & Interfaces

Before success in explicit receipt mode, verify current HEAD and a clean worktree with untracked and submodule changes included. Fail closed on a failed Git query, drift or dirty status, returning no current assurance for the changed checkout.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/gate-receipt-snapshot/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

An ordinary staged edit does not move HEAD. A single final HEAD lookup can miss it. Check the working state again and detect movement across the final checks.

## Acceptance Criteria

1. A clean current audited receipt passes. Static stale and dirty cases fail.
2. Changing from a clean stale receipt to a dirty matching head between reads fails with no current assurance.
3. An intervening staged edit on unchanged HEAD cannot pass.

## Verification Plan

Use real Git commits and a child exit hook to schedule the index edit and branch change. Confirm the marker and both endpoint controls. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
