# Do not steal a lock from a live writer

Tier 3 design, signed off in DEC-103 and implemented under DEC-108.

## Problem Statement

A delayed live writer and a competing writer both committed revision 2 from the same expected revision.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

A positive same-host liveness check outranks age. Reclaim a dead owner under the guard, apply a bounded policy to unknown owners and check ownership again at publication. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

Owner policy, applied by every command that takes the lock:

| Owner record | Lock is reclaimed |
| --- | --- |
| Running process on this host | Never, whatever its age |
| Ended process on this host | At once |
| Process on another host or in another PID namespace | Once older than `--stale-lock-ms` |
| Unreadable, or without token, host and process number | Never; `LOCK_TIMEOUT` prints how to remove it |

A process number that the system gave to another program also counts as running; the message says so.
Ownership is checked again right before the rename and right before the shadow commit. A lost lock is
`LOCK_LOST`, exit 1, and the next writer discards what was left on disk.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-live-lock/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A delayed live writer and a competing writer both committed revision 2 from the same expected revision.
- Age alone cannot distinguish a crashed process from a delayed filesystem operation.

## Acceptance Criteria

1. Pause a live writer after fsync, let another wait past the stale threshold and assert a single revision-2 commit.
2. Retain the dead-owner recovery, guard contention, optimistic conflict and timeout checks. Exercise ownership loss before rename and before commit.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the expired_live_lock reproduction, a valid control and the nearest rejected boundary. Retain the dead-owner recovery, guard contention, optimistic conflict and timeout checks. Exercise ownership loss before rename and before commit. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
