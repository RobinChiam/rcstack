# Bound statistics schema reads

## Problem Statement

Statistics can block indefinitely when the installed event schema is a pipe.

## Non-Goals

Retain the missing log policy and current validation of historical rows.

## Data Shapes & Interfaces

Read the statistics schema with the existing regular file helper. Propagate inspection errors through the CLI error contract.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/statistics-schema-input/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Opening a pipe without a writer can leave an automated summary waiting indefinitely.

## Acceptance Criteria

1. A regular schema supports empty and populated logs.
2. A pipe fails promptly with a structured error.
3. Neither input is modified.

## Verification Plan

Run bounded statistics commands using copied scripts and a synthetic schema under the test directory. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
