# Print an unsupported path escaped like every other state message

Narrows `specs/state-message-escaping/spec.md`: its one raw message is escaped now too.

## Problem Statement

`scripts/rc-state.mjs` printed the path of an `UNSUPPORTED_PATH` error raw when stderr was not a terminal, so
that `rcstack gate` could name it exactly. A line break in the path then put a forged line into a log or a CI
record, the one place where the escaping rule did not hold.

## Non-Goals

- No change to which paths are refused, to ordinary paths in messages, or to other messages the gate passes on.

## Data Shapes & Interfaces

The message has the same form on a terminal, a pipe and a file: one line, control characters, line separators
and bidirectional controls as `u` escapes, a backslash doubled. `rcstack gate` undoes that reversible escape for
this message alone. Its JSON names the exact path as before, and its plain line is escaped once, not twice.
The line break that ends the child's output is removed first, so one that ends the path stays visible.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 message | `scripts/rc-state.mjs`, `scripts/rc-cli.mjs`, `tests/rc-state.test.mjs`, `specs/state-path-escaping/**` | — | `security_builder` |

## Failure Modes

- A path holds text that looks like an escape → its backslash is doubled, so undoing it restores the text.
- A path ends in a carriage return or line feed → both outputs of the gate still show it.
- Another message looks similar inside → only a message that starts with the error code is changed.

## Acceptance Criteria

- [ ] The message is one line for a repository path and a runtime path, for every command.
- [ ] Ordinary characters, also non-ASCII ones, quotes and spaces, print as they are.
- [ ] The gate prints the same escaped path, and its JSON holds the exact one.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/rc-receipt.test.mjs tests/install.test.mjs`
- Hardened: a path with a line break, a terminal sequence, separators, backslashes and a literal escape.
