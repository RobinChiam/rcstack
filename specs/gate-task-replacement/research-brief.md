# Investigation of replacement of active evidence

## Goal

Reject stale evidence if a task is replaced between gate reads, even when the numeric revision repeats.

## Grounded Facts

- Initialization starts a new revision counter (`scripts/rc-state.mjs:887`). The active gate compares four fields that can all recur after a close and reinitialization (`scripts/rc-cli.mjs:667`).
- Reconciliation omits the blocker list and required floor (`scripts/rc-state.mjs:1135`). The full state read supplies both (`scripts/rc-state.mjs:1090`).
- A real replacement at the same branch, base, head and revision with either a new blocker or a higher floor produced identical reconciliation summaries. A mixed gate passed while an immediate gate failed.

## Constraints

DEC-062 requires consistent active state. Use read-only state CLI commands and keep these checks independent of the shadow file layout.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Confirm the complete gate-relevant state across reads. Treat a record disappearing or changing during active inspection as failure even when a replacement reuses its predecessor's identifiers. Comparing only fields common to the reconciliation summaries cannot detect all changes to the blocker list and required floor.
