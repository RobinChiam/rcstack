# Keep the shipped Tier 3 patterns in line with the repo law

## Problem Statement

`AGENTS.md` lists the paths of this repository that need the Tier 3 route, and
`tier3_path_patterns` in `profiles/rcstack-main.yaml` is what escalates a change to them. Nothing
compares the two: removing all five listed paths from the profile still passes validation, so a
Tier 2 change to the profile can switch the escalation off unnoticed.

## Non-Goals

- New Tier 3 paths, or patterns for paths that `AGENTS.md` does not list.
- Any rule for `--profile`: that file may belong to another project.
- Any change to `AGENTS.md`, the profile or its schema.

## Data Shapes & Interfaces

One new repository check runs from slice 2: "every Tier 3 path AGENTS.md lists is matched by a
pattern of the shipped profile". The paths are the code spans in the list items of the
"## Tier 3 Paths" section. Examples in a fence and text in a comment are not items. A listed path that
is itself a pattern must be an entry of the profile, letter for letter.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 check | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/tier3-path-agreement/**` | — | `security_builder` |

## Failure Modes

- The section is renamed, emptied, fenced or commented out → the check fails instead of comparing nothing.
- An item is written without a code span → it is reported, not skipped.
- A listed pattern is matched as if it were a path → only an identical profile entry satisfies it.

## Acceptance Criteria

- [ ] Removing any one listed path from the profile fails and names the path.
- [ ] A path added to `AGENTS.md` alone fails; a wildcard in the profile that covers it passes.
- [ ] A profile without these patterns still passes `--profile`.
- [ ] The shipped tree passes, with one check more than before.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: drop all five patterns together and one at a time.
- Hardened: hide the list in each way above, and validate a foreign profile.
