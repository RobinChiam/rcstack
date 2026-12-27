# Spec: tracked names cannot forge builder output

## Problem Statement

When `adapters/build-release.sh` refuses a tag that holds symbolic links, it prints their names raw. A committed name with an escape sequence, a carriage return or a line break can hide the error on a terminal and leave `build-release: OK` as the visible last line of a refused build. The output of the staged verifier is passed on raw too and can hold the same names. A person or an agent who reads the end of the output must not be misled.

## Non-Goals

- Changing which tags are refused, or any exit code.
- Changing the output of `scripts/verify.mjs` or `adapters/install.sh` when they are run on their own.
- Protecting against a tagged commit whose own scripts are hostile. Those scripts run during the build.

## Data Shapes & Interfaces

Names from the tagged tree and refused argument values are printed with bash `%q` in the C locale: printable ASCII on one line, and an ordinary name unchanged. Link names are printed relative to the archive root. The output of a failed staged check is shown with every line prefixed by `  | ` and every byte outside printable ASCII, tab and line feed replaced by `?`.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 Builder output | `adapters/build-release.sh`, `tests/install.test.mjs`, `specs/builder-name-output/**` | — | `security_builder` |

## Failure Modes

- A name erases the current line or moves the cursor → its control characters are escaped.
- A name holds a line break followed by a success line → the break is escaped, or the line carries the prefix.
- A name holds a C1 control or a text-direction character that a UTF-8 locale calls printable → the C locale escapes it.
- Listing the links fails → the build stops, as for any failed command.

## Acceptance Criteria

- [ ] Refusing a tag with crafted link names prints only printable ASCII, and the refusal is the last line.
- [ ] A crafted directory name in the verifier's findings cannot start a line of the builder's own output.
- [ ] An ordinary link name is printed unchanged, and every refusal still writes no asset.

## Verification Plan

- Mechanical: `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
- Behavioral: `node --test tests/install.test.mjs`.
- Hardened: crafted names in the verifier's findings and in a refused argument, beside an ordinary name.
