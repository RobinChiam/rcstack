# Print names and arguments as visible text

## Problem Statement

The verifier prints file names, profile model names and the `--specs` label as they are. A carriage
return with an escape sequence in a file name erases the `[FAIL]` line on a terminal and shows a
forged `[PASS]` line; a line feed in the `--specs` path starts one. The exit status stays right, but a
person or an installer log shows the wrong verdict.

## Non-Goals

- Refusing such names. What is valid does not change, in the YAML parser or in a schema.
- Escaping letters of any script, tabs, joiners or direction marks, which real names contain.

## Data Shapes & Interfaces

One helper writes control characters, U+2028, U+2029, U+202A to U+202E and U+2066 to U+2069 as JSON
escapes (`\u001b`, `\n`). Check names and arguments are one line. An error message keeps its line
breaks, each behind the indentation of the message. The JSON of `--domain` parses to the same values.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 output | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/verifier-output-escapes/**` | — | `security_builder` |

## Failure Modes

- One message is printed past the helper → every print in the script that holds a name uses it.
- The report of a failing profile is safe but its `--domain` form is not → both are tested.
- Tool output is folded into one line → a syntax error keeps its lines.

## Acceptance Criteria

- [ ] No control character but the line feed and the tab reaches either stream from a name or argument.
- [ ] No line starts with a forged `[PASS]`.
- [ ] Ordinary names, in any script, are printed unchanged.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: hostile file, directory, model, profile and schema names through the command line.
- Hardened: C1 controls and overrides, a projection that must round-trip, and unchanged names.
