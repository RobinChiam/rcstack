---
name: consensus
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

# Consensus

Runs a bounded multi-model deliberation across three identity-distinct panel seats with blind initial collection, one challenge round, preserved dissent, and sole formal auditor review before human decision.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- A single-author multi-source synthesis with an adversarial audit is sufficient — use `research-report`.
- You are evaluating a pinned engineering candidate via one advocate and one adversarial auditor rather than a three-model panel — use `tradeoff-review`.
- The question requires building a time-boxed throwaway prototype to test technical viability — use `viability-spike`.
- You are analyzing an admired product's visible design judgment or observable functional behavior — use `acquire-taste` or `behavior-to-spec`.
- You are implementing an approved decision — use `feature-build` (or `security-critical` for protected paths) as a separate authorized task after the human decides.
- Any touched path matches `tier3_path_patterns` — escalate to `security-critical` while retaining these deliberation and provenance requirements as acceptance criteria.

## Workflow Phases

1. **TRIAGE & ROSTER PREFLIGHT** — `rc-router` has opened state with `rc-state.mjs init` under the canonical playbook name `consensus` (ordinary user wording such as "council" routes here; `council` is not a registered playbook). Before starting deliberation, preflight the complete default three-seat panel (`deep_grounding`, `systems_research`, and `architect_blueprint` as report author and participating member) plus the sole formal auditor (`independent_reviewer`):
   - Resolve each seat through its configured primary/secondary/fallback chain and live availability, searching for a complete eligible combination in configured preference order (never stop at a greedy assignment when another permitted combination works; a collision makes a candidate ineligible for that combination, not globally unavailable).
   - Require **three identity-distinct actual models** using `sameModel` identity semantics plus the executed identity reported by the harness when available. Separate aliases, sessions, effort settings, provider connections, or contexts of the same model do not create additional seats. Recheck if actual execution differs from the request.
   - Resolve the **sole formal auditor** strictly through the actual report author's `review_matrix` chain, excluding every panel member and any other model that contributed to the deliverable (never pick outside that chain; prefer a panel assignment that leaves an eligible auditor). An audited default run therefore requires at least four distinct models overall.
   - Prefer provider/model-family diversity on a best-effort basis among otherwise eligible assignments, reporting the observed mix and any unknown provenance. `driver_kind` is a harness identifier and must never be claimed as proof of a model vendor or family; diversity never overrides model distinctness or authorized routing chains, and provider diversity does not guarantee statistically independent judgment.
   - If fewer than three distinct participants are reachable, **do not start or describe the run as a completed consensus run**: preserve the handoff, surface the shortfall, and stop for a human scope decision. If no eligible formal auditor is reachable, the T2 result cannot be completed (apply existing degraded-run and `ASSURANCE GAP` rules).
2. **RESEARCHING** — pin the decision question, alternatives, criteria, constraints, evidence bundle, candidate revision/digest, and round/time budget in one neutral brief written to `specs/<feature>/research-brief.md` (`contracts/research-brief.md`) so every panel member receives the exact same pinned input.
3. **PLANNING** — `architect_blueprint` writes `contracts/spec.md` to `specs/<feature>/spec.md` defining decision criteria, required position fields, allowed outcome labels (`unanimous`, `conditional`, `majority-with-dissent`, `unresolved`), acceptance criteria, and verification plan.
4. **EXECUTING** — run the bounded deliberation and write flat feature-local files `specs/<feature>/consensus-positions.md` and `specs/<feature>/consensus-report.md` beside `spec.md`, committing them and returning `contracts/work-receipt.md`:
   - **Blind initial round:** collect independent initial positions from all three seats in fresh contexts before revealing peer positions. Each position records recommendation, evidence, assumptions, risks, and what would change it. The coordinator withholds peer outputs and prevents shared-output visibility until all initial positions are returned; shared-checkout subagents must not write discoverable initial answers during the blind round (fresh contexts alone do not guarantee blindness). Preserve initial positions without overwriting them.
   - **One challenge round:** share the complete set of initial positions (neutral member labels may be used to reduce reputation effects while preserving provenance) and run one bounded challenge round focused on material disagreements and missing evidence. Do not silently add unlimited rounds; extra rounds or scope expansion require an explicit revised frame.
   - **Final positions & provenance:** collect final positions and explicit reasons for any revision (new evidence, corrected interpretation, or stronger argument; agreement is not compulsory and disagreement is not automatically a defect). Record stable member IDs, capability seats, requested/actual model identities, available provider provenance, brief/candidate identity, initial/challenge/final positions, and conditions for revisiting in `consensus-positions.md`. Never persist machine-specific provider connection IDs or private chain-of-thought; preserve the concise explanations actually returned.
   - **Decision report:** `architect_blueprint` authors `consensus-report.md` with outcome `unanimous` (all participants support the same scoped recommendation), `conditional` (states exact conditions), `majority-with-dissent` (preserves minority reasoning and evidence), or `unresolved` (legitimate for splits, missing material evidence, or incompatible conditions). Any change to the question, candidate, constraints, or material evidence invalidates affected positions and requires re-pinning and re-collecting affected positions before claiming a current result.
5. **VERIFYING** — run the repository's `verify` command (including `verify.mjs --specs` where applicable) and verify pinned brief/candidate identity, three identity-distinct participants with preserved initial/challenge/final positions, valid outcome label, preserved dissent/conditions, and absence of machine-specific connection IDs. Admit the `architect_blueprint`'s receipts, naming every panel member whose positions the slice commits as an author, through the router's **Receipt admission** step (`rc-receipt.mjs`).
6. **AUDITING** — the sole formal auditor (`independent_reviewer`, distinct from every panel member and contributor via the report author's `review_matrix`) audits report fidelity, evidence, provenance, all participant positions, decision criteria, missing alternatives, and overclaims in a fresh context, returning `contracts/audit-findings.md`. Participant objections are deliberation input, not formal audit counts; neither votes nor mediation can clear the auditor's `Blocker`s or change assurance. `architect_blueprint` integrates any resulting document repairs in `EXECUTING`, followed by fresh `verify` and re-audit. Admit the integrated receipt covering base-to-HEAD through **Receipt admission** with the formal auditor's open finding counts and JSON summary and every author in the range.
7. **AWAITING_REVIEW** — `rc-router` delivers a mediated `contracts/review-map.md` after integrated receipt admission without adding a new source commit, preserving dissent, conditions for revisiting, provenance/diversity mix, and the formal Cross-Model Audit Ledger. Stop for the human's decision; completion does not require unanimity or authorize implementation of the recommendation.
8. **SHIPPED** — after human approval of closeout, transition to `SHIPPED` under the router's **Close out** step. Only once that succeeds, append one telemetry row with `rc-log.mjs` (`builders`: every panel model that produced a position plus the report author and any additional contributor — at least three identity-distinct models; `reviewers`: exactly the sole formal auditor; never log a below-minimum attempt as a completed consensus run) and close state with `rc-state.mjs close`.

For telemetry identity checks, trailing whole-word effort markers (`minimal`, `low`, `medium`,
`high`, `xhigh`, `max`, `ultra`, `ultrathink`) are normalized before the existing identity
comparison (DEC-037). This consensus-local rule covers duplicates, the contributor minimum,
reviewer separation, and audit-count ownership; it does not resolve arbitrary provider aliases
or change other playbooks' matching. Keep requested and reported identities in provenance and
resolve unknown aliases against the live catalog rather than counting them as extra models.

## Exit Gate & Definition of Done

- Three identity-distinct models participated on the common pinned neutral brief with preserved blind initial positions, one bounded challenge round, reasoned final positions, and a faithful `consensus-report.md` (`unanimous`, `conditional`, `majority-with-dissent`, or `unresolved`) beside `specs/<feature>/spec.md`, with no stale post-change positions admitted and no machine-specific provider connection IDs or private chain-of-thought persisted.
- One sole formal auditor (`independent_reviewer` from the report author's `review_matrix`, excluded from every panel member and contributor) audited in a fresh context with `0` open `Blocker`s; neither panel votes nor router mediation dismissed findings or manufactured assurance.
- Applicable `verify` checks exit `0` and the integrated receipt covering base-to-HEAD was `ADMITTED` by `rc-receipt.mjs`.
- Shipping requires achieved assurance of at least `A2`. An `ASSURANCE GAP` banner discloses a shortfall but does not permit shipping, and no gap can be accepted for this playbook: the human chooses between supplying the missing evidence with a current independent audit and abandoning the task with `rc-state.mjs close --abandon`. Any below-minimum participant shortfall stopped incomplete rather than logging a completed run.
- The post-receipt mediated Review Map was delivered without a new source commit, and `rc-log.mjs` validated and appended the telemetry row (enforcing declared contributor distinctness, sole-auditor cardinality, and zero builder/reviewer overlap while live seat occupancy, round blindness, and synthesis fidelity remain router/playbook and independent-audit duties).
