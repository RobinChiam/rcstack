# Spec — One playbook per task

## Problem Statement

One prompt can request several independently checkable outcomes. The user should see which
workflow owns each outcome, what must happen first and what was actually delivered.

## Non-Goals

No additional scheduler, CLI parser, state format, telemetry event, background service or
cross-device queue. Keep the existing playbooks, capability chains, tiers and approvals.
Release and installation are separate operations.

## Data Shapes & Interfaces

For multiple outcomes show a compact plan in chat with an ID, outcome, provisional domain/playbook,
tier and floor, prerequisite IDs and observable completion condition for each task. Surface consequential
assumptions. Check coverage and dependency order before starting. Resolve ambiguous intent only when
it changes the work. A direct lookup stays direct. A single outcome keeps the existing route.

Reconcile first. Run one task at a time, resolve its current profile and capabilities locally,
and retain per-task review, escalation and evidence boundaries. Pass relevant facts, references and
limitations forward. At a pause or finish compare the original outcomes with status and evidence.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| S1 | `specs/task-routing/spec.md`, `specs/task-routing/research-brief.md`, `specs/initialization-build/spec.md` §2.2, `docs/decisions.md` DEC-040 through DEC-042, `skills/rc-router/SKILL.md`, `README.md`, `CHANGELOG.md`, `tests/verify.test.mjs` | None | primary_builder |

## Failure Modes

- Over-splitting a change could dilute review. Keep phases, tests and inseparable changes together at the highest applicable risk.
- A stale or missing plan could lead to duplicate work. Resume active state first and recover remaining intent from chat or ask for missing context.
- A refusal, failed check or unresolved dependency could yield false success. Keep incomplete work visible and hold dependents. Never bypass a refusal via availability fallback.

## Acceptance Criteria

- A single fix with tests retains its original route. Multiple deliverables receive individual routes even across domains.
- Recheck each route at dispatch. A domain change requires fresh context and tier checks before model selection. A T3 discovery triggers escalation and sign-off. No task inherits another's assurance or authorization.
- Complete stateful approval and closeout before advancing. Do not silently abandon work. Carry only the evidence and context needed for the next outcome.
- Report missing, partial, blocked or refused outcomes explicitly. Independent tasks can proceed only when permitted and no active task holds the branch.
- Document the behavior, worked example and persistence limit. Keep the system spec and DEC-040 aligned.

## Verification Plan

Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run`.
Add contract checks for the router and check example routes against real playbook metadata.
Walk the research brief's routing trials in fresh context. Distinguish these dry runs from live
execution on another device.
