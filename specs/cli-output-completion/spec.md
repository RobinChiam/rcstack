# Finish structured output before exiting

## Problem Statement

The structured CLI can return success while leaving the consumer with incomplete JSON.

## Non-Goals

Keep data formats, statistics calculations, error codes and entry detection unchanged.

## Data Shapes & Interfaces

Set the CLI exit status from main and allow pending stream writes to finish. Preserve failure codes and import behavior.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-output-completion/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Forcing immediate process exit interrupts a large stream write even after successful aggregation.

## Acceptance Criteria

1. A large valid report is byte-identical when sent to a direct file and through a pipe.
2. Invalid flags still yield a structured error and nonzero process exit.
3. Direct execution and import behavior remain distinct.

## Verification Plan

Generate 2,500 valid events and compare the complete report over file and pipe outputs. Include a failing invocation with pipefail. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
