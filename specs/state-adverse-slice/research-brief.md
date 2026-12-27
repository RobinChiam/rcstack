# Research brief for keep adverse same-head evidence effective

## Goal

A later current-head slice with an open audit blocker was admitted but the original A2 approval still allowed shipping.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:381`. A later current-head slice with an open audit blocker was admitted but the original A2 approval still allowed shipping.
- The adverse_slice fixture reproduced the behavior on the audit base. Neither review nor shipping may succeed with unresolved adverse evidence at the current revision.

## Constraints

DEC-056 retains adverse findings until a new integrated audit or revision. DEC-008 reserves positive credit for integrated evidence.

## Open Questions

Should adverse slices invalidate approval or be refused until a new integrated review can be supplied?

## Recommended Approach

Record the need for re-audit separately from the prior integrated approval when adverse same-head slice evidence is admitted. Clear the hold only on a fresh full audit or changed head. Treating slices as irrelevant to negative evidence preserves stale approval after a new blocker.
