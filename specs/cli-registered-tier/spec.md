# Preserve the registered minimum in static route projections

## Problem Statement

The static command can display fewer checks than the registered minimum when installed metadata is damaged.

## Non-Goals

Do not modify the source registry, local profiles, live dispatch, escalation or installation. Keep the existing Socratic exception at its registered default.

## Data Shapes & Interfaces

Require an integer installed tier in 0 through 3 and a recognized assurance label from A0 through A3. Use the higher of the registered and installed defaults, reject explicit downgrades below either, and preserve the stricter tier on escalation. Apply the Socratic exception only to matching metadata.

## Non-Overlapping File Slices

| Slice | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Plan | `specs/cli-registered-tier/**` | Confirmed reproduction | architect_blueprint |
| Policy | `docs/decisions.md`, `specs/initialization-build/spec.md` | Plan | architect_blueprint |
| Regression and fix | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | Policy | primary_builder |

## Failure Modes

Trusting a damaged lower default can disable state, receipt and review gates. Forcing the registry alone could weaken a higher installed tier.

## Acceptance Criteria

1. Damaged T3 and T2 metadata cannot lower the default or an explicit request below the registry.
2. Damaged Socratic metadata restores normal floor and verification. Its valid default still gets A0.
3. A higher installed default remains binding. Invalid or missing tier and assurance values return an error.

## Verification Plan

Test default, explicit and lowered tiers in copied playbooks. Check valid and damaged Socratic controls and rerun the full projection fixture. Run `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`. The full gate `node --test tests/*.test.mjs` remains blocked while its installer calls are prohibited. Record the exact focused results and obtain fresh independent review of the verified revision.
