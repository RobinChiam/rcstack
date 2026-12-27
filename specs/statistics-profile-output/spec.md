# Include profile counts in plain statistics

## Problem Statement

The text summary omits the available profile counts.

## Non-Goals

Keep JSON, filters, totals and the empty summary unchanged.

## Data Shapes & Interfaces

Print nonempty per-profile counts in the text statistics summary alongside the tier counts.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/statistics-profile-output/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Without the breakdown a user must reconstruct profile counts manually.

## Acceptance Criteria

1. Show each observed profile count.
2. Filters apply consistently.
3. Keep existing tier counts and JSON output.

## Verification Plan

Compare plain and JSON summaries for two profiles and a filtered result. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
