---
name: tradeoff-review
profile: rcstack-engineering
entry_mode: router_only
default_tier: 2
required_assurance: A2
required_capabilities:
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

# Tradeoff Review

Evaluates a pinned engineering candidate and its alternatives through separate evidence-grounded advocate and adversarial perspectives, formal single-auditor review, and router mediation for a human decision.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- You are implementing an approved feature or fix — use `feature-build` or `bug-root-cause`.
- You are shaping a brand-new project idea in chat before any pinned candidate exists — use `project-planning`.
- You need a broad multi-source investigation without a pinned engineering candidate — use `research-report`.
- You need a bounded three-model panel deliberation with blind initial positions and preserved dissent — use `consensus`.
- You need a throwaway prototype to test whether an approach works at all — use `viability-spike`.
- Any touched path matches `tier3_path_patterns` — escalate to `security-critical`.

## Workflow Phases

1. **TRIAGE** — `rc-router` has opened state with `rc-state.mjs init`. Pin the exact candidate identity (commit SHA, spec, or design artifact), constraints, alternatives, and supporting evidence scope. Any subsequent candidate change invalidates earlier perspectives and audit evidence.
2. **RESEARCHING** — `systems_research` prepares the neutral candidate brief in `contracts/research-brief.md` beside the owning `spec.md`, recording the pinned candidate, constraints, alternatives, and supporting evidence anchors so both advocate and adversarial contexts receive the exact same brief.
3. **PLANNING** — `architect_blueprint` writes `contracts/spec.md` to `specs/<feature>/spec.md` defining the evaluation criteria, required trade-off dimensions, acceptance criteria, and verification plan.
4. **EXECUTING** — `architect_blueprint` serves as the **advocate and report author** (recorded as the report builder). In an isolated advocate context receiving the pinned candidate brief, it drafts the raw advocate perspective (grounding every claimed benefit in evidence and reporting weak or absent support honestly) and writes the candidate decision report in feature-local documents beside `spec.md`, commits them, and returns `contracts/work-receipt.md`.
5. **VERIFYING** — run the repository's `verify` command (mechanical: spec layout and references; behavioral: both candidate pinning and evidence anchors are present, and required trade-off sections are populated). Admit the `architect_blueprint`'s slice receipt through the router's **Receipt admission** step (`rc-receipt.mjs`).
6. **AUDITING** — resolve the adversarial reviewer (`independent_reviewer`) strictly through the actual report author's `review_matrix` and require a different model (`reviewer != builder`). In a fresh context receiving the same pinned candidate brief and the committed decision report, the adversarial reviewer acts as the **sole formal auditor**, producing the raw adversarial perspective and `contracts/audit-findings.md` covering acceptance criteria, failure modes, unsupported strengths, and material costs. Both raw perspectives are preserved in feature-local documents beside `spec.md` before the integrated receipt: the report author (`architect_blueprint`) integrates the raw adversarial perspective and any reviewed document changes in `EXECUTING`, which then receive fresh `verify` and formal re-audit before integrated receipt admission. Reject stale evidence after any candidate change and re-pin both perspectives to the updated candidate. An open `Blocker` returns to `EXECUTING` for a fix and a re-audit, or closes when a fresh audit no longer reports it. The human decides between fixing and abandoning and cannot waive it, and mediation never clears it. Admit the integrated receipt covering base-to-HEAD through **Receipt admission** with the formal auditor's open finding counts and JSON summary and every author in the range (advocate recorded as report builder, adversarial reviewer as auditor).
7. **AWAITING_REVIEW** — `rc-router` mediates with a human-facing synthesis in `contracts/review-map.md`, delivered **after** integrated receipt admission without adding a new source commit. The synthesis cites both perspectives, records agreements and unresolved disputes, preserves the formal Cross-Model Audit Ledger, and states what evidence or conditions would change the recommendation. Mediation adds no auditor and creates no audit counts. If either perspective is missing, report the review as incomplete and surface an `ASSURANCE GAP` (never imply completion of the missing review work). Stop for the human's decision.
8. **SHIPPED** — after the human records the decision and approves closeout, transition to `SHIPPED` under the router's **Close out** step. Only once that succeeds, append the telemetry row with `rc-log.mjs` (builders: the report author; reviewers: the sole formal adversarial auditor) and close state with `rc-state.mjs close`.

## Exit Gate & Definition of Done

- Candidate, constraints, alternatives, and supporting evidence were pinned identically across separate advocate and adversarial contexts, with no stale post-change evidence admitted.
- Both raw perspectives are preserved in feature-local documents beside `spec.md` prior to the integrated receipt, and any integrated document edits were verified and audited before receipt admission.
- `architect_blueprint` is recorded as report builder and the `independent_reviewer` from that author's `review_matrix` (`reviewer != builder`) is the sole formal auditor; router mediation added no auditor, no audit counts, and no post-receipt commit.
- The `verify` command exits `0`, the integrated receipt was `ADMITTED` by `rc-receipt.mjs`, and `0` open `Blocker`s remain. Any missing perspective is explicitly surfaced to the human with an `ASSURANCE GAP`.
- Shipping requires achieved assurance of at least `A2`, or the human's explicit acceptance of a permitted gap on the exact revision under the router's **Assurance shipping invariant**. Acceptance never replaces independent review, and an `ASSURANCE GAP` banner alone does not permit shipping. Otherwise the human chooses between supplying the missing evidence with a current independent audit and abandoning the task with `rc-state.mjs close --abandon`.
- The human-facing mediated Review Map was delivered and the telemetry row was appended by `rc-log.mjs`.
