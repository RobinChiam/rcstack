# Refuse a detached shadow history

Tier 3 design, signed off in DEC-103 and implemented under DEC-122.

## Problem Statement

State is read at, and committed to, HEAD of the shadow repository. After a checkout of an older commit
there, `show` and `reconcile` report an old revision as in sync, and the next write forks the history.

## Non-Goals

- Requiring a branch called `main`: older runtimes start on another default branch.
- Detecting another attached branch or a reset one.

## Data Shapes & Interfaces

Every command that reads state refuses a HEAD that is detached or names no branch with `RUNTIME_DETACHED`, writes nothing, and
names the runtime, its branches, the `git checkout <branch>` that repairs it, and how to keep commits
that were made meanwhile. Writers read the state under the lock first, so they refuse too.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 state | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- HEAD is detached at the newest commit. It is refused as well, because the next write would fork.
- A branch and a tag share a name. The branch list uses full refs without their prefix.

## Acceptance Criteria

- [ ] All five commands and `rcstack gate` refuse, for a branch of any name, and leave every ref alone.
- [ ] The printed repair brings back the newest revision, and the task goes on.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/install.test.mjs`
