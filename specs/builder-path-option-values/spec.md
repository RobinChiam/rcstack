# Spec: release builder path options need a value

## Problem Statement

`adapters/build-release.sh --source-repo ""` is accepted and packages the repository of the current directory. A wrapper that passes an unset variable therefore builds a release from whatever repository it happens to stand in. The same applies when the value is missing and the next option takes its place: `--out-dir --source-repo=<dir>` creates a directory with that name and packages the default repository. A path option without a path must stop the build.

## Non-Goals

- Changing the defaults that apply when an option is not given.
- Changing the checks for `--tag` and `--repo`, which already refuse an empty value.
- Changing the installer or the installed CLI.

## Data Shapes & Interfaces

`--out-dir` and `--source-repo`, in both the separate and the `=` form, refuse an empty value, `-h` and any value that starts with `--`. The builder prints `build-release: error: <option> needs a directory` and exits 1 before it touches a repository or a directory. A directory whose name starts with `--` can still be given as a path such as `./--name`. This is the rule that the installed CLI applies to its own path options.

## Non-Overlapping File Slices

| Slice | Owns (exact paths or globs) | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 Builder options | `adapters/build-release.sh`, `tests/install.test.mjs`, `specs/builder-path-option-values/**` | — | `security_builder` |

## Failure Modes

- An unset variable becomes an empty value → refused, and the current directory is never used in its place.
- An option takes the place of a value → refused, so its own meaning is not lost.
- A later valid value follows an empty one → still refused, because the empty value shows a mistake.

## Acceptance Criteria

- [ ] Both options refuse an empty value, a missing value and a following option in both forms, and write nothing.
- [ ] A build from a repository that holds the same tag does not fall back to it.
- [ ] A path to a directory whose name starts with `--` and `--source-repo .` keep working.

## Verification Plan

- Mechanical: `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
- Behavioral: `node --test tests/install.test.mjs`.
- Hardened: a repeated option, a following option and a directory name that looks like an option.
