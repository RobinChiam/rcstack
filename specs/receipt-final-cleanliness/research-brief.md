# Research brief for bind direct receipt admission to a coherent git view

## Goal

Admission joined an earlier clean worktree with an audit that only became valid after an edit. Both stable endpoints failed.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:654`. Admission joined an earlier clean worktree with an audit that only became valid after an edit. Both stable endpoints failed.
- The dirty-race fixture reproduced the behavior on the audit base. Schedule a tracked edit immediately before the first valid audit arrives. The direct validator and state admission must fail.

## Constraints

Section 5.3 requires clean Git evidence and DEC-053 requires matching independent evidence.

## Open Questions

Approve a final Git recheck in direct and state admission without promising a lock over the target checkout?

## Recommended Approach

Recheck the selected Git revision and clean worktree after validating the bounded audit and before granting credit. Preserve the distinction between direct ancestor slices and the explicit current-head CLI gate. Checking Git only before the audit read can combine two individually invalid observations.
