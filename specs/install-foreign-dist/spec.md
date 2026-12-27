# Spec: Refuse to replace a `dist` directory that rcstack did not create

## Problem Statement

The installer replaces whatever directory sits at `<rcstack-home>/dist` and deletes the old one. When
`--rcstack-home` names an unrelated directory by mistake, such as a web project with its own build
output, the dry run reports zero collisions and the real run would delete that output permanently.

## Non-Goals

- Detecting local edits inside a genuine installed `dist`, which stays disposable.
- Overlap between `dist` and preserved directories, or destinations inside the source.

## Data Shapes & Interfaces

An existing `dist` may be replaced only when it is an empty directory or holds the regular file
`skills/rc-router/SKILL.md`. Otherwise the installer reports a `COLLISION` naming the directory and the
way forward: move it aside, or choose another `--rcstack-home`. No flag and no output line of a
successful run changes.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Refusal, regression tests and this spec | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-foreign-dist/**` | None | `security_builder` |

## Failure Modes

- Requiring `install-meta.json` blocks the repair run after a crash between the swap and the metadata write; the marker is therefore inside the tree.
- A foreign `dist` appears after preflight; the same check runs again immediately before the swap.
- An unreadable directory looks empty; a failed listing counts as foreign content.

## Acceptance Criteria

1. A non-empty `dist` without the marker fails in dry-run and real mode, and nothing changes.
2. A missing or empty `dist`, and an installed one without `install-meta.json`, still install.
3. A foreign `dist` that appears during staging is refused, and staging and the lock are cleaned up.

## Verification Plan

Run `node --test tests/install.test.mjs`, `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
Real promotion runs only inside the test file, against temporary homes. Hardened evidence: the
crash-repair case and the directory planted while staging is in progress.
