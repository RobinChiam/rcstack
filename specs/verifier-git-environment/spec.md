# Ask git about the named directory only

This is the verifier's part of the owner-approved proposal to bind git operations to the selected
repository. The state and receipt scripts carry theirs in the parent proposal's own directory.

## Problem Statement

The verifier asks git which paths are ignored, without the variables that select another repository.
The list omits `GIT_ALTERNATE_OBJECT_DIRECTORIES` and `GIT_CEILING_DIRECTORIES`, and the second one
makes git find no repository for a specs directory below the root. Configuration injected through
`GIT_CONFIG_COUNT` or `GIT_CONFIG_PARAMETERS` can name an excludes file, which hides an untracked file
in a closed directory from the default run.

## Non-Goals

- The excludes files that the repository, the user or the system configures. They are documented
  sources, wherever `HOME`, `XDG_CONFIG_HOME` or `GIT_CONFIG_GLOBAL` say the configuration is.
- `--include-ignored`, which asks git nothing.

## Data Shapes & Interfaces

`gitIgnoredPaths(dir)` keeps its signature. Its child environment is the caller's without the nine
location variables, `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_<n>`, `GIT_CONFIG_VALUE_<n>` and
`GIT_CONFIG_PARAMETERS`. The environment of the calling process does not change.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| :--- | :--- | :--- | :--- |
| S1 environment | `scripts/verify.mjs`, `tests/verify.test.mjs`, `specs/verifier-git-environment/**` | — | `security_builder` |

## Failure Modes

- An injected `safe.directory` is dropped too → git refuses the repository, and every path is judged.
- A variable has no visible effect today → the test records what git is given, not only the result.

## Acceptance Criteria

- [ ] Each location variable, alone and with the others, leaves the ignored set of the root and of a
      directory below it unchanged.
- [ ] An injected excludes file hides nothing; the repository's and the user's own still count.

## Verification Plan

- Command: `node scripts/verify.mjs`, `node --test tests/*.test.mjs`, `bash adapters/install.sh --dry-run`
- Behavioral: a hostile value for each variable against a repository with ignored files.
- Hardened: a stand-in for git that records its environment.
