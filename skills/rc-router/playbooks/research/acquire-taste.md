---
name: acquire-taste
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

# Acquire Taste

Analyzes an admired product's visible design judgment into evidence-anchored, trade-off-aware principles and tests their transfer on a separate target case before human review.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- You are building a visual specimen or interactive artifact to demonstrate extracted principles — hand off through `rc-router` to `artifact-build` (or `vibe-iterate` only when the human explicitly requests an exploratory sketch under its disclosed exception).
- You are implementing product code or cloning a reference product — use `feature-build` in a separate authorized task (this playbook performs neither product source extraction nor product implementation).
- You are deriving a functional behavior matrix and implementation plan from observable product workflows — use `behavior-to-spec`.
- You are answering a general cited decision question or running a three-model panel deliberation — use `research-report` or `consensus`.
- Any target path matches `tier3_path_patterns` — escalate to `security-critical`.

## Workflow Phases

1. **TRIAGE** — `rc-router` has opened state with `rc-state.mjs init`. Pin the reference product, page, version, or dated capture, the screens and workflows in scope, the admired qualities identified by the human, and the receiving project's audience and constraints. Confirm this run performs no product source extraction, no product implementation, no automatic edits to global `rules/`, and no automatic installation of reference-supplied skills or tools.
2. **RESEARCHING** — `deep_grounding` and `systems_research` inspect actual supplied or accessible references and record `contracts/research-brief.md` plus feature-local reference notes beside `spec.md`. Begin with visible product experience: hierarchy, typography, spacing/density, component composition, navigation, feedback, motion, wording, and interaction details. Never infer internal architecture from visual appearance. Keep evidence scope strict: a static screenshot supports visible appearance only — it does not establish motion, keyboard behavior, responsiveness, or undisplayed states. Missing evidence stays explicitly `unknown`.
3. **PLANNING** — `architect_blueprint` writes `contracts/spec.md` to `specs/<feature>/spec.md`, defining the extraction scope, principle schema, acceptance criteria, verification plan, and selecting at least one target screen, workflow, or design brief **excluded from initial extraction** for the application check.
4. **EXECUTING** — `architect_blueprint` authors and commits feature-local `taste-guide.md` and `application-check.md` beside `spec.md` and returns `contracts/work-receipt.md`:
   - **`taste-guide.md`** uses stable `T-NNN` principle identifiers. Every principle MUST include:
     - an observation with a resolvable reference anchor and its evidence scope;
     - the proposed principle and rationale, explicitly distinguishing `observed` behavior, `documented` rationale, and `inferred` rationale;
     - the benefit, cost/trade-off, applicable context, and a context where it should not be applied;
     - a concrete example and counterexample (labeling hypothetical examples explicitly);
     - a proposed adaptation to the target project and how that adaptation could be assessed;
     - human preference or approval where provided, without attributing unstated preferences to the human.
     Reject vague guidance that cannot inform a concrete choice, and describe design principles rather than claiming to know a reference designer's intent.
   - **`application-check.md`** applies `taste-guide.md` to the excluded target screen, workflow, or design brief, identifying the case and recording proposed decisions linked to `T-NNN`, alternatives, exceptions, and human feedback when available. Keep this a written design exercise; route any visual specimen separately through `rc-router` (`artifact-build`, or `vibe-iterate` if explicitly requested as an exploratory sketch).
5. **VERIFYING** — run the repository's `verify` command (including `verify.mjs --specs` where applicable). Mechanical checks verify feature-local spec layout and valid references; behavioral checks verify unique `T-NNN` IDs, resolvable reference anchors, evidence-scope consistency (catching unsupported motion, keyboard, or responsiveness claims derived from static screenshots), labeled rationale, trade-offs/non-applicable contexts, examples/counterexamples, and `application-check.md` traceability to `T-NNN`. Admit the `architect_blueprint`'s receipt through the router's **Receipt admission** step (`rc-receipt.mjs`).
6. **AUDITING** — `independent_reviewer` audits the committed feature-local documents in a fresh context against the pinned references, examining observations, evidence limits, inference labels, trade-offs, and transfer to the separate application case, returning `contracts/audit-findings.md`. Missing anchors, unsupported observed-motion claims from static captures, unstated human preferences, or inferred designer intent presented as fact are `Blocker`s returning to `EXECUTING`. Once settled, admit the integrated receipt covering base-to-HEAD through **Receipt admission** with the open finding counts, the reviewer's JSON summary and every author in the range.
7. **AWAITING_REVIEW** — deliver `contracts/review-map.md` after integrated receipt admission without a new source commit. Human review judges whether the guide captures the admired qualities and suits the target context. `A2` measures the verified and audited process, not an objective score for taste. Stop for human approval.
8. **SHIPPED** — after human approval, transition to `SHIPPED` under the router's **Close out** step. Only once that succeeds, append the telemetry row with `rc-log.mjs` and close state with `rc-state.mjs close`.

## Exit Gate & Definition of Done

- Feature-local reference notes, `taste-guide.md`, and `application-check.md` sit beside `specs/<feature>/spec.md`, with pinned reference scope and no automatic global rule edits, reference skill installs, source extraction, or product implementation.
- Every `T-NNN` principle carries an anchored observation with explicit evidence scope, observed/documented/inferred rationale distinction, benefit, cost/trade-off, applicable and non-applicable contexts, concrete example and counterexample (hypotheticals labeled), target adaptation with assessment method, and only stated human preferences.
- `application-check.md` applies the guide to at least one case excluded from initial extraction, tracing concrete decisions, alternatives, and exceptions to `T-NNN` IDs.
- Applicable `verify` checks exit `0`, receipts were `ADMITTED` by `rc-receipt.mjs`, and `independent_reviewer` audited observations, inference labels, evidence limits, trade-offs, and transfer in a fresh context with `0` open `Blocker`s.
- Shipping requires achieved assurance of at least `A2` (measuring the verified and audited process, not an objective taste score), or the human's explicit acceptance of a permitted gap on the exact revision under the router's **Assurance shipping invariant**. Acceptance never replaces independent review, and an `ASSURANCE GAP` banner alone does not permit shipping. Otherwise the human chooses between supplying the missing evidence with a current independent audit and abandoning the task with `rc-state.mjs close --abandon`.
- The Review Map was delivered and the telemetry row was appended by `rc-log.mjs`.
