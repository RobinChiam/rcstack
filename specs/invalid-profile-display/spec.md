# Report unusable selected profile entries

## Problem Statement

A nonregular local profile masks a valid fallback in routing, yet inspection describes the fallback as active.

## Non-Goals

No changes to profile mutation, validation or routing.

## Data Shapes & Interfaces

Report an unavailable selection when a present non-link local entry blocks a needed domain. Preserve local main precedence and the existing link exclusion policy.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/invalid-profile-display/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

Skipping an invalid high priority entry hides a routing failure.

## Acceptance Criteria

1. An invalid main entry prevents a successful status report.
2. A nonregular legacy entry matters only when no local main is selected.
3. Removing the invalid entry restores fallback.

## Verification Plan

Use isolated directory fixtures and check status and profile list with and without a usable local main. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
