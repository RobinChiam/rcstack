# Spec: Print existing link targets escaped

## Problem Statement

The installer prints the target of an existing link as it is. A target with a newline or a terminal
escape can add lines that look like the installer's own result, so a person or an agent that reads
the output can be misled. The exit code stays correct.

## Non-Goals

- Escaping names of files in the source or the profiles directory, or paths given by the caller.
- Changing which links are kept, repointed or refused.

## Data Shapes & Interfaces

Every existing link target is printed in shell-quoted form: unchanged when it holds only ordinary
characters, otherwise escaped on one line, such as `$'/x\n'`. This covers the repoint lines for skill
and CLI links, the CLI collision and the refusal when the CLI link changes during the install. The
comparison and the file operations still use the exact target.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 output | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-escaped-links/**` | — | `security_builder` |

## Failure Modes

- A forged status line on stdout or stderr → the target stays on one line.
- Bytes that only some terminals or locales interpret → everything outside ASCII is escaped too.
- The escaped text is compared or written → escaping happens only where a line is printed.

## Acceptance Criteria

- [ ] With a hostile target there is exactly one result line and no control byte in the output.
- [ ] The hostile skill link is repointed; the hostile CLI link is refused and unchanged.
- [ ] An ordinary target is printed as before.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: newline, escape, carriage return and non-ASCII bytes on all four printing paths.
