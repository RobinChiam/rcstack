---
name: behavior-to-spec
profile: rcstack-research
entry_mode: router_only
default_tier: 2
required_assurance: A2
required_capabilities:
  - deep_grounding
  - systems_research
  - architect_blueprint
  - independent_reviewer
contracts:
  - contracts/research-brief.md
  - contracts/spec.md
  - contracts/work-receipt.md
  - contracts/audit-findings.md
  - contracts/review-map.md
---

# Behavior to Spec

Derives an independent, evidence-traced implementation specification and behavior matrix from observable product behavior, authorized documentation, traffic observations, and supplied logs.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- You are implementing the analyzed product — use `feature-build` (or `security-critical` for protected paths) as a separate engineering task after this spec is approved.
- You are answering a general technical decision from sources without deriving a scenario-level behavior matrix — use `research-report`.
- You are analyzing an admired product's visible design judgment into a taste guide rather than mapping functional behavior — use `acquire-taste`.
- You need a time-boxed throwaway prototype to test technical feasibility — use `viability-spike`.
- You discover a need for a completed visual or interactive artifact during analysis — hand off separately through `rc-router` to `artifact-build` while preserving this analysis context.
- You discover a need for a reusable helper tool during analysis — route tool creation separately through `rc-router` (`tool-iterate`, `feature-build`, or `security-critical` according to its actual risk) and preserve this analysis handoff.

## Workflow Phases

1. **TRIAGE** — `rc-router` has opened state with `rc-state.mjs init`. Pin the target product version, workflows in scope, inputs, desired outcomes, and authorized evidence sources. Confirm this run performs neither product source extraction nor product implementation.
2. **RESEARCHING** — `deep_grounding` and `systems_research` analyze normal product interaction, public or supplied documentation, authorized traffic observations, and supplied logs into `contracts/research-brief.md` stored beside the owning `spec.md`. Build a structured **behavior matrix** where every row records:
   - scenario identifier;
   - preconditions;
   - action;
   - observable result;
   - evidence anchor;
   - status: `observed`, `inferred`, or `unknown`.
   If a helper would be useful later, defer it until closeout. For a required tool, preserve the analysis handoff and enter `BLOCKED`. Follow the router's prerequisite rules before any separate tool work. Never start a second task on the occupied branch.
3. **PLANNING** — `architect_blueprint` writes `contracts/spec.md` to `specs/<feature>/spec.md`, tracing every essential observable outcome from the behavior matrix to testable acceptance criteria in an independent implementation plan covering alternatives, failure handling, and milestones. Keep uncertainty visible: every inferred requirement must carry either an evidence anchor or an explicit scope decision, and unknowns that prevent a credible plan must be flagged explicitly.
4. **EXECUTING** — `architect_blueprint` finalizes and commits the feature-local documents beside the owning `spec.md` (research brief, behavior matrix, independent implementation plan, and supporting notes) without implementing the analyzed product, and returns `contracts/work-receipt.md`.
5. **VERIFYING** — run the repository's `verify` command (including `verify.mjs --specs` where applicable). Mechanical checks confirm feature-local spec layout and valid references; behavioral checks confirm every essential acceptance criterion traces to a behavior-matrix scenario identifier and evidence anchor or explicit scope decision, with `observed`, `inferred`, or `unknown` status recorded. Admit the `architect_blueprint`'s receipt through the router's **Receipt admission** step (`rc-receipt.mjs`).
6. **AUDITING** — `independent_reviewer` audits the committed feature-local documents in a fresh context against the behavior matrix and evidence sources, returning `contracts/audit-findings.md`. The reviewer checks critical observations, source traceability, and overclaims (especially inferred behaviors presented as observed facts). Unknowns that prevent a credible implementation plan are surfaced as `Blocker`s and return to `EXECUTING`. Once settled, admit the integrated receipt covering base-to-HEAD through **Receipt admission** with the open finding counts, the reviewer's JSON summary and every author in the range.
7. **AWAITING_REVIEW** — deliver `contracts/review-map.md` summarizing the behavior matrix coverage, traced acceptance criteria, visible unknowns, and Cross-Model Audit Ledger. Stop for human review.
8. **SHIPPED** — after human approval, transition to `SHIPPED` under the router's **Close out** step. Only once that succeeds, append the telemetry row with `rc-log.mjs` and close state with `rc-state.mjs close`. Any subsequent engineering implementation starts as a separate routed task.

## Exit Gate & Definition of Done

- The behavior matrix covers scoped workflows with scenario identifier, preconditions, action, observable result, evidence anchor, and `observed`, `inferred`, or `unknown` status on every row.
- Every essential acceptance criterion in the independent implementation plan traces to an evidence anchor or explicit scope decision, with alternatives, failure handling, and milestones documented beside `spec.md`.
- No product source extraction and no product implementation occurred in this run.
- The `verify` command exits `0` and the integrated receipt was `ADMITTED` by `rc-receipt.mjs`.
- An `independent_reviewer` different from the author audited traceability, critical observations, and overclaims in a fresh context; `0` open `Blocker`s remain. Unknowns that do not prevent a credible plan are explicitly surfaced for human decision.
- Shipping requires achieved assurance of at least `A2`, or the human's explicit acceptance of a permitted gap on the exact revision under the router's **Assurance shipping invariant**. Acceptance never replaces independent review, and an `ASSURANCE GAP` banner alone does not permit shipping. Otherwise the human chooses between supplying the missing evidence with a current independent audit and abandoning the task with `rc-state.mjs close --abandon`.
- The Review Map was delivered and the telemetry row was appended by `rc-log.mjs`.
