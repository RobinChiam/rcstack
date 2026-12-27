# Investigation of mixed active task snapshots

## Goal

Use one consistent branch, working tree and task when checking assurance.

## Grounded Facts

- The active state gate checks the revision and recorded head from two reads (`scripts/rc-cli.mjs:597`, `scripts/rc-cli.mjs:626`). Both values can be identical across branches.
- The first read contains the Git drift assessment. The second supplies blockers and assurance (`scripts/rc-cli.mjs:629`, `scripts/rc-cli.mjs:641`).
- A real test repository switched between a blocked task and an already stale task with identical revision numbers and recorded heads. Each one failed alone. The combined result was PASS A2. A new commit during the gap also passed.

## Constraints

The active-state gate in the Phase 2 CLI spec must fail on drift, open blockers or an unmet floor. State reads are read-only.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Require consistent active-task identity, revision and Git reconciliation across the CLI state gate. Reject drift and missing state during the check. Comparing just the shadow revision and recorded head permits two tasks on different branches to supply parts of one decision.
