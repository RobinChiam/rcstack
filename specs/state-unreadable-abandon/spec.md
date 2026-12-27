# Abandon a task whose committed record cannot be read

Tier 3 design, signed off in DEC-103 and implemented under DEC-128.

## Problem Statement

When the committed state file cannot be parsed, every command fails with `CORRUPT_STATE`, also
`close --abandon`. The branch stays blocked until somebody repairs the shadow repository by hand.

## Non-Goals

- Repairing or guessing the content, or closing an unreadable task as `SHIPPED`.
- Working around a shadow repository that git itself cannot read (`GIT_FAILED`).

## Data Shapes & Interfaces

`close --expected-rev <N> --abandon` removes a record that fails with `CORRUPT_STATE` and commits the
removal as `state(<repo>/<branch>): UNREADABLE -> ABANDONED`. The commit body and stderr say that the
content was unreadable, and name the commit that still holds it. The JSON result has `rev: null` and
`unreadable: true`.

`--expected-rev` stays mandatory. It must match when the text still has one usable `rev:` line;
otherwise there is nothing to compare and any number is accepted. Every other command still refuses,
and its message now names this way out.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 close | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- A readable task is removed by the new path. It is taken only after `CORRUPT_STATE`.
- Bytes that are not UTF-8 make git see a local change and refuse. The removal is forced for this path
  only, under the lock and after the path check.
- The commit fails. The next writer restores the file from history, as for any other close.

## Acceptance Criteria

- [ ] Garbage, an unknown schema and invalid UTF-8 can each be abandoned, and a new task can start.
- [ ] `show`, `reconcile`, `transition`, `init` and plain `close` refuse and change nothing.
- [ ] A wrong `--expected-rev` is refused when the revision can still be read.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs`
