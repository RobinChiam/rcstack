# Keep the task on its branch when another ref shares the name

## Problem Statement

The state script read the checked-out branch in git's short form. When a tag or another ref has the
same short name, git prints `heads/<name>`, so the task was looked up under a different identity: the
active task and its blocker disappeared, `reconcile` reported an idle repository, a second `init`
succeeded on the same checkout and the state gate turned from FAIL to PASS.

## Non-Goals

- No change to the state format, the state path layout or an explicit `--branch`.
- No automatic move of a task that an older version filed under `heads/<name>`.

## Data Shapes & Interfaces

The live branch is the full symbolic ref of `HEAD` without its literal `refs/heads/` prefix. A `HEAD`
that names anything outside `refs/heads/` is treated as detached.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 branch identity | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs`, `specs/state-branch-identity/**` | — | `security_builder` |

## Failure Modes

- A tag, remote-tracking ref or other ref shares the branch name → only the full ref is read.
- A branch is really named `heads/<name>` → it keeps an identity of its own.
- A task was created by an older version while such a tag existed → it stays readable and can be
  closed with an explicit `--branch heads/<name>`; it is never adopted by the plain branch.

## Acceptance Criteria

- [ ] Creating a ref that shares the branch name, for plain and slashed branches, changes no output of
      `show`, `reconcile` or the state gate, and a second `init` is still refused.
- [ ] A task created before the fix under the plain branch name is found and can move.
- [ ] A branch named `heads/<name>` and a branch named `<name>` have separate tasks.

## Verification Plan

- Command: `node scripts/verify.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: `node --test tests/rc-state.test.mjs tests/rc-cli.test.mjs`
- Hardened: same-named tag, tag `heads/<branch>`, slashed branch, remote-tracking ref, foreign `HEAD`
