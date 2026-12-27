# Spec: Ignore inherited git location variables in the installer

## Problem Statement

A git hook or `git rebase --exec` exports variables such as `GIT_DIR`. The installer passed them to its
git calls, so it reported and recorded another repository's commit for the source, and `git init` of the
runtime directory could act on that other repository. This is the installer part of the git target
isolation work; the state, receipt and gate scripts have their own spec.

## Non-Goals

- Dropping identity or configuration variables, `GIT_CONFIG_*` included.
- Changing how the source checkout is found or validated, or the release path, whose commit is given.

## Data Shapes & Interfaces

`adapters/install.sh` unsets, once and before its first git call or child process: `GIT_DIR`,
`GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`,
`GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_NAMESPACE`, `GIT_CEILING_DIRECTORIES`, `GIT_PREFIX`.
The caller's environment is unchanged. Options and output are unchanged.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 installer | `adapters/install.sh`, `tests/install.test.mjs`, `specs/install-git-isolation/**` | — | `security_builder` |

## Failure Modes

- `GIT_WORK_TREE` without `GIT_DIR` makes `git init` fail after the swap → never inherited.
- A hook in a linked worktree names the main repository → the source still reports its own commit.
- A caller uses a temporary index on purpose → it is ignored; the checkout's own index decides.

## Acceptance Criteria

- [ ] With each variable, and all together, naming a decoy, the source line equals that of a clean environment.
- [ ] A real install creates the runtime repository in its own home and leaves the decoy byte-for-byte unchanged.
- [ ] A linked worktree reports its own commit under the variables of the main repository.

## Verification Plan

- Command: `node scripts/verify.mjs`
- Mechanical: `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/install.test.mjs`
- Hardened: a missing `GIT_DIR`, all variables together, and a linked worktree.
