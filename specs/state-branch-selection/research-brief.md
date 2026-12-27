# Research brief for bind new state to the actual selected branch

## Goal

An explicit different branch name initialized its task with the checked-out branch’s unrelated commit.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:206`. An explicit different branch name initialized its task with the checked-out branch’s unrelated commit.
- The wrong_branch fixture reproduced the behavior on the audit base. Never create a named task with the wrong revision. Reject a non-ancestral base before mutation.

## Constraints

DEC-005 requires Git to win and DEC-045 requires an ancestral base.

## Open Questions

Should initialization on another named branch be rejected outright or explicitly resolve that branch without checking it out?

## Recommended Approach

Enforce matching branch identity on initialization under lock. Preserve intentional detached naming and read-only inspection of a named branch. Refuse advancement with a non-ancestral base. Treating the branch override as a display label allows an unrelated revision to become authoritative.
