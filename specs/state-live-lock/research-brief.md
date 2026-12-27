# Research brief for do not steal a lock from a live writer

## Goal

A delayed live writer and a competing writer both committed revision 2 from the same expected revision.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:653`. A delayed live writer and a competing writer both committed revision 2 from the same expected revision.
- The expired_live_lock fixture reproduced the behavior on the audit base. Pause a live writer after fsync, let another wait past the stale threshold and assert a single revision-2 commit.

## Constraints

DEC-005 requires one atomic writer and exactly one revision increment.

## Open Questions

Should an unidentifiable owner require manual recovery after timeout or remain eligible for the current age-based recovery?

## Recommended Approach

A positive same-host liveness check outranks age. Reclaim a dead owner under the guard, apply a bounded policy to unknown owners and check ownership again at publication. Age alone cannot distinguish a crashed process from a delayed filesystem operation.
