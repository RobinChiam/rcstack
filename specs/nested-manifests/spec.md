# Find dependency manifests anywhere in the owned tree

## Problem Statement

The rule against `package.json` dependencies reads the root manifest only. A root manifest that
declares `workspaces`, together with a nested manifest that declares the dependency, passes. So does a
nested manifest or a `node_modules` directory on its own inside an open owned directory.

## Non-Goals

- Fields that add no dependency by themselves, such as `overrides`, `bundleDependencies` and `imports`.
- Lock files, and anything in custom top-level directories, which validation never reads (DEC-015).
- The linked root manifest, which has its own rule.

## Data Shapes & Interfaces

Every `package.json` in the owned tree is judged like the root one: a regular file, valid JSON, and no
entry in `dependencies`, `devDependencies`, `optionalDependencies`, `peerDependencies` or `workspaces`.
A `node_modules` entry anywhere in the owned tree is one finding; its content is not listed. Nested
paths follow the ignore rule of owned subtrees: skipped when git ignores them, unless
`--include-ignored` is given, which the installer always does. The root entries are judged regardless.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 manifests | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/nested-manifests/**` | V06 | `security_builder` |

## Failure Modes

- A workspace points into a custom directory nobody reads → declaring any workspace fails.
- A nested manifest is unreadable, malformed or not a regular file → reported, never skipped.
- A harmless manifest is refused → one without dependencies or workspaces stays valid.

## Acceptance Criteria

- [ ] A nested manifest with any dependency field fails, with or without a root manifest.
- [ ] A non-empty `workspaces` fails in list and object form; an empty list passes.
- [ ] A nested `node_modules` fails once, without a line for each package in it.
- [ ] Manifests outside the owned tree are not read.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: each case above in a copy of the repository.
- Hardened: ignored nested paths with and without `--include-ignored`, a directory named `package.json`, and names that only resemble one.
