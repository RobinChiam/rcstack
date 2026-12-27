# Distinguish empty and unreadable shadow history

Tier 3 design, signed off in DEC-103 and implemented under DEC-105.

## Problem Statement

A missing commit object was treated as an idle repository. The next write orphaned the last known task file.

A runtime directory that exists but cannot be inspected had the same consequence through an earlier
guard: with no read permission, or with a regular file in its place, it read as "no active task" and
`reconcile` reported an idle repository in sync.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Distinguish a genuinely unborn reference from an unreadable referenced commit. Treat missing Git objects and unexpected inspection failures as errors before any recovery. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

History counts as never started only when HEAD is an unborn branch, no ref exists, not even a broken
one, and the repository holds no commit object. A runtime counts as absent only when its path does not
exist; a link with a missing target exists. Everything else is `GIT_FAILED`, exit 1, naming the path,
with the same wording as the state gate for an unreadable directory.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-unreadable-history/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A missing commit object was treated as an idle repository. The next write orphaned the last known task file.
- A failed commit lookup alone cannot prove the shadow repository has never had a commit.
- A reader races the first commit of a new runtime. It looks at HEAD again before it reports damage.
- The first commit is interrupted after its object is written and before its ref is. The runtime is
  refused as damaged until an operator inspects it, because this cannot be told from a lost ref.

## Acceptance Criteria

1. A missing referenced commit fails inspection and transition without renaming the working state.
2. An unborn repository remains idle. Restoring the missing object makes the original task readable at the prior revision.
3. A rejection leaves every unrelated file and the last committed task history unchanged.
4. A missing or empty branch ref, an empty commit object and a HEAD moved to another unborn branch are refused like criterion 1.
5. An existing runtime that cannot be used is an error naming the path for every command, never idle: no permission (`EACCES`), a regular file at or above the path (`ENOTDIR`), a link loop or a dangling link. A runtime that does not exist, or has no shadow repository yet, remains idle.

## Verification Plan

Extend the existing suite with the broken_history reproduction, a valid control and the nearest rejected boundary. An unborn repository remains idle. Restoring the missing object makes the original task readable at the prior revision. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
