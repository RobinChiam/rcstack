# Name the exact commit and checkout in task state

Tier 3 design, signed off in DEC-103 and implemented under DEC-126.

## Problem Statement

`rc-state.mjs init --base-sha deadbeef` accepts a branch or tag named `deadbeef` when no such commit
exists, so a task can record a base nobody confirmed. Separately, `--repo link/../work` is collapsed as
text before git opens it, so the task is filed for a sibling checkout instead of the one the file system
opens. The receipt gate closed both weaknesses in its own script; these are the same ones in this script.

## Non-Goals

No change to receipts, the CLI, `--runtime-dir`, recorded tasks or existing repositories.

## Data Shapes & Interfaces

- `--base-sha` names a commit object by its full ID or by a prefix that only one commit has. A prefix
  that is also a ref for another commit is refused with `AMBIGUOUS_COMMIT`; anything else that is not a
  commit ID, including the ID of an annotated tag or tree, with `UNKNOWN_COMMIT`.
- `--repo` reaches git as supplied. The physical work tree and git directory that git reports give the
  task its identity. An empty value still means the current directory.

`--repo` is checked as supplied and in its absolute form. A component with a control character or a
name that is not UTF-8 is refused even when a later `..` cancels it, since git still walks through it.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Behavior and regression | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | DEC-107, DEC-115 | security_builder |

## Failure Modes

- Revision lookup prefers refs over abbreviated IDs, so checking only that a name resolves is not enough.
- Collapsing `..` before links are resolved can select a clean sibling at the same commit.

## Acceptance Criteria

1. A hexadecimal branch or tag name without a matching commit is refused before the runtime is created.
2. Full IDs and unique prefixes keep working, also beside a ref of that name for the same commit.
3. A path through a linked directory and a parent step selects the checkout git opens, in every command.
4. Relative, empty, linked and ordinary parent-step spellings keep selecting the same repository.

## Verification Plan

Add both reproductions and the controls above to `tests/rc-state.test.mjs`. Run that file, the CLI and
installer suites, `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
