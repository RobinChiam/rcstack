# Research brief for bound lock inspection for special files

## Goal

A named pipe at the lock path blocked a transition beyond its 50 ms deadline.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:584`. A named pipe at the lock path blocked a transition beyond its 50 ms deadline.
- The lock_fifo fixture reproduced the behavior on the audit base. A pipe or linked lock must never cause an unbounded wait or a state change.

## Constraints

The state writer advertises bounded acquisition and single ownership in §5.2.

## Open Questions

Should invalid lock objects be reported as invalid immediately rather than waiting for the timeout?

## Recommended Approach

Inspect lock and guard metadata using bounded reads of regular files. Refuse nonregular entries and avoid blocking on a substituted pipe. A blocking read can defeat the timeout check before the polling loop regains control.
