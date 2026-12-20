# Phase 2 — execution quality and portability

## Problem Statement

Limit context overhead and catch planning, device and verification problems before they compromise a result.

## Non-Goals

No Phase 3 script changes, sync service, new contracts, preferences, release or activation.

## Data Shapes & Interfaces

Use existing role chains, Markdown instructions, a copyable chat handoff and a criterion column in the Review Map. Trial prompts are manual. Their route metadata is checked offline.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| S0 | `specs/execution-quality/**`, `specs/initialization-build/spec.md`, `docs/decisions.md` | None | architect_blueprint |
| S1 | `skills/rc-setup/SKILL.md`, `skills/rc-init/SKILL.md`, `skills/rc-doctor/SKILL.md`, `skills/rc-retro/SKILL.md` | S0 | primary_builder |
| S2 | `skills/rc-router/**`, `contracts/spec.md`, `contracts/review-map.md`, `docs/routing-scenarios.md`, `tests/verify.test.mjs`, `README.md`, `CHANGELOG.md` | S0, S1 | primary_builder |

## Failure Modes

Reject overlapping ownership and circular dependencies before building. Preserve protected-route escalation, audit isolation and mobile checks when loading less text. Treat missing evidence and missing capabilities as explicit limits.

## Acceptance Criteria

- 05, 27. Simulations state limits. Real protected effects require T3 sign-off. Promotion covers the original prototype or starts clean.
- 10, 11, 12. Focus delegation on its scope. Check plans before execution and map outcomes to evidence, including gaps.
- 16, 21, 22, 23. Report per-workflow readiness. Adopt existing repos without forcing modules. Diagnose without mutations and compare repairs against baseline. Keep telemetry explanations tentative.
- 17, 25. Offer a portable, minimal dependency or session handoff in chat without secrets or runtime paths.
- 18, 20. Shorten the router, retain specialized gates and supply a repeatable prompt set with expected stops.
- 26. Repeated identical failures trigger diagnosis. Successful verification visits do not.

## Verification Plan

Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run`. Check route metadata, exercise negative cases and have an independent reviewer walk the scenarios against the exact revision.
