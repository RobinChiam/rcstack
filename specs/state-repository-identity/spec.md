# Separate tasks for same-named repositories

Tier 3 design, signed off in DEC-103 and implemented under DEC-107. The state format is unchanged; the default storage path is not.

## Problem Statement

Two repositories named `app` on the same branch can read and mutate each other's tasks. The state writer needs a repository identity shared by linked worktrees, even when another clone has the same branch and commits.

## Non-Goals

No edits to Git configuration, target files, old commits, telemetry format, receipt fields or installed runtimes. No automatic identity transfer between machines.

## Data Shapes & Interfaces

Use Git's canonical common directory as local identity, preserving whitespace in filesystem names. Check Git errors before resolving, and fail closed on ambiguous paths. Use the existing display slug, a reserved separator outside the old slug alphabet, and a SHA-256 hex digest of the physical directory as the default repository path component. Keep the branch slug and v2 labels. Never store the raw path. A move to a new common directory changes the default identity.

Keep explicit `--repo-name` as an intentional named namespace, including access to legacy records. When a committed legacy record exists and no new record exists, default operations must report the ambiguous task and how to select it, without reading its contents into another repository, writing a migration, returning idle, or overwriting it. Confirm legacy ownership before continuing by name.

The separator is `@`. The slug beside the digest is the folder that holds the shared git directory, not
the checked-out folder, so worktrees of a bare repository share one namespace too. The refusal is
`LEGACY_STATE`, exit 1, for all five commands; it prints the command that shows the record and never
its content. The state gate and `rcstack status` have no name option, so they report this error until
the record is closed. A task created on purpose with `--repo-name <folder name>` looks the same as a
legacy record and is treated the same way while the repository has no task of its own on that branch.

## Non-Overlapping File Slices

| Slice | Owned files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/state-repository-identity/**` | Reproduced collision | architect_blueprint |
| Contract | `specs/initialization-build/spec.md`, `docs/decisions.md`, `README.md` | Signed plan | security_builder |
| Behavior | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | Contract | security_builder |

## Failure Modes

- Another clone shares a name, branch and commits. Distinct common directories yield distinct paths for all five commands.
- A linked or aliased worktree names the same Git repository. Resolve the physical common directory before computing the key.
- A symbolic link to the repository or to a subdirectory changes the name. Derive the name from the
  physical common directory, and look for an old record under the link's name as well.
- The repository changes while waiting for the lock. Revalidate the identity before any recovery, rename or write.
- A pre-upgrade task has no unique owner. Preserve it, surface ambiguity and require deliberate selection. Do not infer ownership from ancestry.
- A repository is moved or renamed. It starts with no task, and nothing reports the old one, because no
  path is recorded. Moving it back restores access; closing tasks before a move avoids the question.

## Acceptance Criteria

1. In two independent same-named repositories, the second starts idle, cannot show, transition or close the first task, and can initialize its own. Closing either leaves the other's revision and bytes intact. Repeat with identical history.
2. A linked worktree can inspect the same task by branch. Existing branch escaping and collision tests remain effective.
3. Legacy reads by explicit name never rewrite history. Ambiguous default access fails closed. No raw filesystem location is persisted.
4. Repeat a competing-writer test and a failed-commit rollback using the new storage path. Preserve all assertions about revision, tree cleanliness and the last committed bytes.

## Verification Plan

Reproduce first with two disposable Git repositories and a shared temporary runtime. Extend the existing state suite with the cases above. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when the test harness is authorized. Require a fresh cross-family review of the exact verified revision and zero open Blockers or Majors. Keep the assurance gap visible while approval or evidence is missing.
