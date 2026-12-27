# See model names through typographic hyphens and markup

## Problem Statement

The ban on concrete model names in model-agnostic files matches each source line as raw bytes. A
name pasted from a document with a typographic hyphen, or with only part of it emphasized or set as
code, passes the validator although every reader sees the same name.

## Non-Goals

- Look-alike letters, character entities, HTML tags and links used to hide a name on purpose.
- A name split across two lines, and any change to `sameModel` or to profile checks.

## Data Shapes & Interfaces

`findModelNames(text, extraNames)` keeps its signature and result shape. Each pattern is tried on the
line as written and then on a plain copy: U+2010 to U+2015 and U+2212 become `-`, the soft hyphen and
zero-width characters are removed, and whole runs of `*`, backticks, `~~` and emphasis `_` are removed.
A dash or `*` between spaces and a `_` inside a word stay. A pattern reports a line at most once.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 matcher | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/model-name-markup/**` | — | `security_builder` |

## Failure Modes

- Only the marker touching a letter is removed, so a bold family name before its version passes → whole runs are removed.
- Removing `_` joins a snake_case name into one word → intraword underscores stay, and the raw line is still matched.
- Ordinary punctuation starts to look like a version separator → spaced dashes and bullets are left alone.

## Acceptance Criteria

- [ ] Names with U+2010, U+2011 or U+2013, with bold, italic or code on one part, or with a zero-width character fail with their line number.
- [ ] A profile-bound name written the same way fails too.
- [ ] Every spelling caught before is still caught, once per pattern and line, and ordinary marked-up prose passes.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: `findModelNames` spellings and a repository copy with a pasted name in a contract.
- Hardened: neighboring prose with the same characters names no model.
