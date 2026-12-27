# Reject conflicting rollback selectors before listing

## Problem Statement

Users can receive a successful listing when they supplied mutually exclusive selectors.

## Non-Goals

Do not change recovery, filesystem writes, backup validation or the default no-argument listing. The preview flag remains independent.

## Data Shapes & Interfaces

Reject an empty named backup. Allow at most one of --list, --latest and --profile. Fail with a usage error before the listing or preview path when different selectors conflict, regardless of order.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/rollback-selector-validation/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

An early return can hide a conflicting selector. Refusal must happen before validation or restoration, while each individual mode retains its normal behavior.

## Acceptance Criteria

1. Every pair of distinct selectors fails, including list combined with a name or latest.
2. Default listing and a single selector continue to work with or without an applicable preview.
3. Rejected and preview invocations leave the fixture unchanged.

## Verification Plan

Exercise both argument orders and ordinary individual commands against an isolated backup with matching file snapshots. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
