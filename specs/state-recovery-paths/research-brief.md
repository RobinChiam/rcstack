# Research brief for keep state recovery inside the shadow repository

## Goal

A redirected state parent can move or overwrite a target note before Git rejects the transition.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:750`. A redirected state parent can move or overwrite a target note before Git rejects the transition.
- The symlink_parent and redirected_transition fixture reproduced the behavior on the audit base. Reject the linked parent on init and transition before creating an orphan or changing any target bytes.

## Constraints

DEC-001 and DEC-005 forbid target writes. The enforcement spec requires symlink failures to leave committed state intact.

## Open Questions

May the writer reject all redirected state parents beneath the runtime root, including intentional local links?

## Recommended Approach

Validate every owned state-directory component and the leaf before synchronization, recovery, rollback, write and close. Recheck the destination while holding the lock and before publishing. A leaf-only check permits a directory link to redirect earlier recovery operations.
