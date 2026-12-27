# Bound lock inspection for special files

Tier 3 design, signed off in DEC-103 and implemented under DEC-117.

## Problem Statement

A named pipe at the lock path blocked a transition beyond its 50 ms deadline.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Inspect lock and guard metadata using bounded reads of regular files. Refuse nonregular entries and avoid blocking on a substituted pipe. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

Before each attempt to take the lock, a lock or guard path that holds a link, pipe, directory or other
special file stops the command at once with `LOCK_INVALID`; the object is left in place. Owner records
are opened without following links or blocking, checked again on the open file and read up to 4 KiB. A
larger file has no usable owner, so it is never taken over (DEC-108). The age of a lock is its own.

Nothing but a regular file is ever removed at the lock or guard path, however old it is. When such an
object, a guard that stays busy for two seconds, or any error stops the release after a command finished,
the result of the command stands. A note on stderr names each file that is left and how to remove it.

The lock is never removed without the guard, not even by its owner: a writer in another PID namespace or on
another host may take it over at any moment, and the removal would then hit the lock of that writer. A
blocked release therefore leaves both files and names both. A later writer learns that the owner is gone,
or that the lock is old enough, and that the guard is in the way. Without the guard it reclaims the lock.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-lock-file-type/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A named pipe at the lock path blocked a transition beyond its 50 ms deadline.
- A blocking read can defeat the timeout check before the polling loop regains control.

## Acceptance Criteria

1. A pipe or linked lock must never cause an unbounded wait or a state change.
2. An ordinary busy lock still times out, and dead-owner recovery remains available.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the lock_fifo reproduction, a valid control and the nearest rejected boundary. An ordinary busy lock still times out, and dead-owner recovery remains available. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
