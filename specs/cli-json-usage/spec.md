# Keep structured errors for invalid arguments

## Problem Statement

A requested JSON response disappears on option parsing failure.

## Non-Goals

Keep normal plain stderr and nonzero exit behavior.

## Data Shapes & Interfaces

Honor a standalone --json request on option parsing errors across route, who-reviews, stats and gate.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-json-usage/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Mixed error channels require callers to guess whether parsing failed.

## Acceptance Criteria

1. Missing or unknown options give a JSON error when requested.
2. Plain invocations retain stderr and exit 1.
3. Valid calls are unchanged.

## Verification Plan

Exercise both modes and both flag positions on all four commands. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
