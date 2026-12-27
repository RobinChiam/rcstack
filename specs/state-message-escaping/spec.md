# Show untrusted text escaped in state messages

Tier 3 design, signed off in DEC-103 and implemented under DEC-121.

## Problem Statement

Receipt fields, file names, branches and recorded text reach stderr as they are. A newline or escape
sequence in them can forge an `rc-state: OK` line or hide a refusal on a terminal. Exit status, JSON
and state stay correct.

## Non-Goals

- Refusing such names, or changing any JSON output or the state file.

## Data Shapes & Interfaces

Every message, list item and note passes through one helper that uses the form of `rcstack`: control
characters, line separators and bidirectional controls appear as a `u` escape and a backslash is
doubled. Reasons for a rejected receipt keep one line each. Plain `show` escapes its body the same way.
Its frontmatter values are JSON strings, so there only the unsafe characters change. An unforeseen error prints one
escaped line, then its stack frames.

One message is different. `rcstack gate` must be able to name the exact unsupported path, and its test
requires that, so `UNSUPPORTED_PATH` is written raw when stderr is not a terminal and escaped when it is.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 state | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | none | `security_builder` |

## Failure Modes

- A printed command contains an escaped character and cannot be copied. The message says so.
- Literal text looks like an escape. Its backslash is doubled, so the two stay apart.

## Acceptance Criteria

- [ ] No receipt field, audit key, file name, branch, lock owner or recorded text can start a line.
- [ ] Ordinary paths and all JSON output are unchanged byte for byte.

## Verification Plan

- Mechanical: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral and hardened: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs tests/install.test.mjs`
