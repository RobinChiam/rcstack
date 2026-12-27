# Spec: Print names and link targets found on disk escaped

## Problem Statement

The installer prints the target of an existing link as it is. A target with a newline or a terminal
escape can add lines that look like the installer's own result, so a person or an agent that reads
the output can be misled. The exit code stays correct. Names of custom profiles, of entries in the
source and of the source directory itself have the same effect.

## Non-Goals

- Escaping the home and rcstack home, which the caller names and which cannot hold a newline.
- Changing which links are kept, repointed or refused.

## Data Shapes & Interfaces

Every existing link target is printed in shell-quoted form: unchanged when it holds only ordinary
characters, otherwise escaped on one line, such as `$'/x\n'`. This covers the repoint lines for skill
and CLI links, the CLI collision and the refusal when the CLI link changes during the install. The
comparison and the file operations still use the exact target.

The same form is used for custom profile names, unexpected entries in the source `skills/`, symbolic links
in the source and the source path, which reads as it is when it holds only printable ASCII. The report of
a failed `scripts/verify.mjs` keeps its lines, each indented by two spaces, with every other control
character replaced by `?`.
Error text of the `find` call that lists the source is replaced by a message of the installer.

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
- [ ] A hostile custom profile, source entry, source link or source directory name adds no line and no control character.
- [ ] Ordinary targets and names are printed as before.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: newline, escape, carriage return and non-ASCII bytes on every printing path.
