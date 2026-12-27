# Preserve significant whitespace in Git paths

Tier 3 design, signed off in DEC-103 and implemented under DEC-115.

## Problem Statement

A target whose name ends in a space inherited the neighboring directory’s HEAD and status.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Remove only the Git output terminator for paths. Preserve leading and trailing filename whitespace and reject paths that cannot be represented safely. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

DEC-107 already reads the target's work tree and git directory without trimming. This change does the
same for the runtime directory and refuses, with `UNSUPPORTED_PATH`, any repository or runtime path,
supplied or printed by git, that contains a control character or is not valid UTF-8. Node decodes such
bytes to U+FFFD, which can name a neighbor, so a real U+FFFD in a name is refused as well.

The runtime directory is judged as supplied, before a later `..` cancels any component, then in its
absolute form and as it resolves, since a plain link can lead to an unsupported name. Every command and
the exported `ensureRuntime` do this through one function, before anything is created.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-git-path-bytes/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A target whose name ends in a space inherited the neighboring directory’s HEAD and status.
- Trimming the entire output can name a different valid repository.

## Acceptance Criteria

1. Select the intended HEAD for neighboring app and app-with-space repositories, or refuse an ambiguous input.
2. Exercise a subdirectory and a linked worktree. A lookup failure must never fall back to a neighboring directory.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the trailing_space reproduction, a valid control and the nearest rejected boundary. Exercise a subdirectory and a linked worktree. A lookup failure must never fall back to a neighboring directory. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
