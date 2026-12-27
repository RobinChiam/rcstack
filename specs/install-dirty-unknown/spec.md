# Spec: Do not record a failed git status as a clean checkout

## Problem Statement

The installer ignores the exit status of `git status`. When it fails, for example on a damaged index,
a modified checkout is printed as `uncommitted changes: false` and recorded as `"dirty": false`.

## Non-Goals

- Refusing the install: the content was already validated, only its provenance is unclear.
- Changing how the commit is found, or the release path, whose metadata is given.

## Data Shapes & Interfaces

| Source | Printed | `install-meta.json` |
| :--- | :--- | :--- |
| `git status` succeeds | `true` or `false` | `"dirty": true` or `false` |
| not a git checkout | `false`, as today | `"dirty": false`, as today |
| git fails on a checkout | `unknown`, and a warning on stderr | no `dirty` key |

A source counts as a checkout when git names its commit, or when `.git` exists in it or in a directory
above it. The metadata readers already accept a missing `dirty` (`specs/cli-metadata-fields/spec.md`).

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 status result | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-dirty-unknown/**` | — | `security_builder` |

## Failure Modes

- Git refuses the whole repository, so no commit is known either → `.git` still marks a checkout.
- Git fails after printing some output → the exit status decides, not the output.
- A source archive below an unrelated, unusable `.git` → `unknown`, never a false `clean`.

## Acceptance Criteria

- [ ] A checkout with a damaged index previews and installs with `unknown` and a warning, and records no `dirty`.
- [ ] A checkout that git cannot open at all is treated the same way.
- [ ] Clean, modified and non-git sources print and record what they did before, without a warning.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: an unusable `.git`, and the installed CLI reading metadata without `dirty`.
