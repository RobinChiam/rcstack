# Reject nonregular inputs in static routing

## Problem Statement

A selected profile can be a named pipe. Reading it as a regular file waits for an unrelated writer.

## Non-Goals

Preserve the existing routing precedence, eligibility checks, profile validation and default tiers. Do not change shared scripts or filesystem objects.

## Data Shapes & Interfaces

Require a regular file before reading a selected profile, schema or playbook. Surface a clear error for a selected nonregular entry. Keep the existing final-link refusal or fallback behavior.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/routing-input-types/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Falling through to another profile on a present but invalid type would hide a broken local selection. A read must not block on a pipe substituted during opening.

## Acceptance Criteria

1. The local profile, shipped profile, schema and playbook pipe cases each exit 1 promptly with a file-type diagnostic.
2. Real controls before and after each replacement still project the intended result.
3. No entry is rewritten, and static profiles keep their existing priority.

## Verification Plan

Use temporary playbook and profile copies, named pipes with no writer, a bounded process timeout and valid before-and-after commands. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
