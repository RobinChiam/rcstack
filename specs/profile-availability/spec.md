# Report an unavailable routing profile accurately

## Problem Statement

Diagnostic commands can name an absent default or mark a local filename active even though it was ignored.

## Non-Goals

Keep routing precedence, profile validation rules, link policy, backup handling and all writes unchanged. This is a read-only reporting change.

## Data Shapes & Interfaces

Resolve only existing eligible names for display. Continue listing custom files. If no recognized local routing file or shipped default is available, mark the active profile unavailable, fail status clearly and make doctor inspect the missing fallback. Doctor must also check the fallback for a partial set of local legacy profiles.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/profile-availability/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `adapters/rcstack.sh`, `tests/install.test.mjs` | Policy | primary_builder |

## Failure Modes

A custom configuration can exist without providing any of the three routes. Filename alone is insufficient to claim active status.

## Acceptance Criteria

1. A usable shipped fallback is reported even when unrelated local profiles exist.
2. If none is available, the listing identifies unavailability and retains custom names. Doctor and status report failure.
3. A local name excluded by existing selection rules cannot be labeled active. Valid local precedence and unchanged files remain intact. Verify partial and complete legacy sets independently.

## Verification Plan

Inspect custom-only, valid default, absent default, invalid local label and restored local fixture cases and compare snapshots. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
