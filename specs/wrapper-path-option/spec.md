# Preserve structured errors for missing home arguments

## Problem Statement

The shell wrapper interprets the next option as a directory and loses the structured error.

## Non-Goals

Preserve valid paths, priority, metadata and command forwarding.

## Data Shapes & Interfaces

Do not use an empty or long-option token as a directory override when selecting the structured CLI. Reject missing values before dispatch using the structured usage-error format and forward valid arguments unchanged.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/wrapper-path-option/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Mistaking an option for a path sends the command to the wrong directory.

## Acceptance Criteria

1. Missing home values preserve the parser diagnostic.
2. Both home flags leave the output switch available to the parser.
3. Explicit valid roots retain priority.

## Verification Plan

Compare the wrapper with the direct CLI using a copied runtime and malformed home flags. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
