# Select the requested runtime for shell commands

## Problem Statement

With a custom runtime, inspection and profile recovery can select a different installation from the structured CLI. Users must be able to identify the exact runtime before acting on it.

## Non-Goals

No change to promotion, uninstall, release update, the state or log writers, symlink rules, or the validity requirements for profiles and backups.

## Data Shapes & Interfaces

For `status`, `doctor`, `profile`, `rollback` and `version`, resolve the runtime using an explicit `--rcstack-home` first, then nonempty `RCSTACK_HOME`, then `.rcstack` in the harness home selected by `--home` or `HOME`. Preserve both flag spellings. An environment override changes only the runtime. Preserve the existing newline check.

## Non-Overlapping File Slices

| Slice | Owned paths | Prerequisite | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-runtime-home/**` | Reproduction | architect_blueprint |
| Contract | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Commands | `adapters/rcstack.sh`, `tests/install.test.mjs` | Contract | primary_builder |

## Failure Modes

Selecting the default despite an override can inspect or restore the wrong profile. Let explicit flags take precedence, preserve the two independent roots, and isolate inherited runtime settings in the tests.

## Acceptance Criteria

- A selected runtime with spaces in its name produces the same results as an explicit runtime for each command and the list, diff and validation profile modes.
- Both explicit flag spellings override a conflicting variable. An empty variable falls back. A newline in the selected path fails.
- Profile recovery leaves the other installation intact. Harness diagnostics continue to use the harness home.

## Verification Plan

Exercise the existing install suite's dedicated shell fixture first, then compare both roots externally. Run the verifier, full test suite and installer dry run where authorized. Record a gap for the full suite while its activation calls are prohibited. Require independent review of the committed range.
