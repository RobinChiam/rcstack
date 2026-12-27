# Reject ambiguous or overlapping static reviewer choices

## Problem Statement

Ambiguous aliases and effort labels can select a different matrix row, defeat an exclusive role or present a builder as its own reviewer.

## Non-Goals

Preserve valid catalog spellings, current defaults and the shared matchers. Do not change profiles, live resolution or receipt validation.

## Data Shapes & Interfaces

Use the existing normalized identity comparison for recognized effort labels. Reject ambiguous matches and compare every possible reviewer against the supplied builder, including fallback and tier-specific choices. Propagate resolution errors in both route and who-reviews.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-reviewer-identity/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

A matrix key can match the requested builder without matching a reviewer that is also an alias for that builder. A missing row can send the builder to itself through the default fallback.

## Acceptance Criteria

1. Unambiguous effort-suffixed names resolve to the same independent reviewer as the canonical identity. Exclusive roles still fail.
2. Ambiguous names fail in both row orders. Fully qualified distinct names remain valid.
3. A candidate that matches the actual builder fails the route and reviewer query. Ordinary unlisted names retain their fallback.

## Verification Plan

Use disposable profile copies and both static commands. Run the registered route and tier matrix checks as a compatibility control. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
