---
name: artifact-build
profile: rcstack-engineering
entry_mode: router_only
default_tier: 2
required_assurance: A2
required_capabilities:
  - systems_research
  - architect_blueprint
  - primary_builder
  - independent_reviewer
contracts:
  - contracts/research-brief.md
  - contracts/spec.md
  - contracts/work-receipt.md
  - contracts/audit-findings.md
  - contracts/review-map.md
---

# Artifact Build

Delivers a project-owned human-facing visual or interactive artifact whose behavior, real rendering, and explanation accuracy are verified and independently audited before human review.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- You are building ordinary feature code, library code, or shipping software rather than a human-facing visual or interactive deliverable — use `feature-build`.
- You are creating a reusable project helper tool or narrow MCP tool — use `tool-iterate`.
- The human explicitly selects a throwaway exploratory visual sketch and accepts non-audited sketch status — use `vibe-iterate` (never relabel an `artifact-build` task as a sketch to bypass a failed gate; there is no blanket T1 exemption merely because an artifact is personal or small).
- You are writing a text research report, a design-principle guide, or a behavioral spec without delivering a visual artifact — use `research-report`, `acquire-taste`, or `behavior-to-spec` (and hand off back to `rc-router` for `artifact-build` if a completed visual deliverable is later needed).
- Any target path matches `tier3_path_patterns` or an effect crosses a security-sensitive boundary — escalate to `security-critical` while retaining these artifact verification requirements as acceptance criteria. Classify persistent writes and external access by their actual effects under the existing router rules; neither label alone implies Tier 3.

## Workflow Phases

1. **TRIAGE** — `rc-router` has opened state with `rc-state.mjs init`. Confirm the deliverable is a human-facing visual or interactive artifact (such as a standalone HTML/CSS/JavaScript/SVG explainer, interactive diagram, or visual demonstration; other visual formats require a format-appropriate verification plan and an available tool to inspect the actual output, because HTML checks cannot certify another format). Follow the target project's established layout and tracking policy; where no equivalent exists, recommend `artifacts/README.md` alongside `artifacts/<artifact-slug>/index.html` and `artifacts/<artifact-slug>/assets/` with a single pointer in the project's root `AGENTS.md` (nested instructions only when operating rules differ). Feature planning and verification records stay beside the owning `spec.md` under `specs/<feature>/`, never under `artifacts/`; task state, receipts, and telemetry stay outside the target repository.
2. **RESEARCHING** — `systems_research` writes `contracts/research-brief.md` beside `spec.md`: audience, intended learning or usage outcome, source material, explicit assumptions, supported formats, runtime, input ranges, and side effects. Inspect existing project assets and tooling first. Specify every essential interaction and independently established expected results before building.
3. **PLANNING** — `architect_blueprint` writes `contracts/spec.md` to `specs/<feature>/spec.md` with feature-local acceptance criteria covering explanation accuracy, behavior, presentation, and relevant accessibility. Name the actual check commands and available renderer/inspection tools. Record any external fonts, network resources, data, or runtime prerequisites, preferring a self-contained deliverable when practical. Classify persistent writes, credentials, external access, shared interfaces, or protected boundaries by their actual effects rather than artifact size; escalate any Tier 3 match to `security-critical` while keeping artifact acceptance criteria intact.
4. **EXECUTING** — `primary_builder` implements only the agreed artifact and its local resources under target-project conventions, preferring versioned deliverable sources and reproducible outputs. When adding, renaming, or retiring an artifact under an `artifacts/` index, update `artifacts/README.md` with purpose, entry point and opening instructions, prerequisites, and a pointer to the owning `spec.md` and `artifact-verification.md`. Commit the work and return `contracts/work-receipt.md`.
5. **VERIFYING** — execute and record all three artifact check layers in `specs/<feature>/artifact-verification.md` before audit:
   - **Behavior:** run applicable mechanical `verify` checks and automated behavioral tests exercising every essential interaction, at least two meaningful supported input/state variations, an applicable boundary or failure case, and reset/repeat behavior where present. Static artifacts instead verify rendering, resources, and content invariants without inventing meaningless interactions.
   - **Real rendering inspection:** open the exact candidate in a real renderer/browser using available project or harness tooling. For responsive HTML, inspect intended wide and narrow viewports and important changed states, checking clipping, overlap, overflow, legibility, labels, focus/keyboard operation, loading/console failures, and reduced-motion behavior where motion is used. Record observed defects and fixes rather than a generic assertion that the page looks polished.
   - **Explanation accuracy:** trace material claims to sources or explicit assumptions, verify calculations and diagram/state relationships against independently established expected values, and distinguish illustrative simulations from measured data.
   - **Verification record & receipt gate:** record candidate source identity and exact output digest (required whenever the reviewed output is generated outside the tracked tree, linking the output digest to its generating source revision so reviewers inspect the exact same output; never assume a receipt over tracked source proves an unrelated generated file), commands and real results, renderer/environment and viewport/state coverage, capture references matching the final candidate, inspected defects and disposition, explanation checks, and any unmet requirement. Material changes invalidate affected captures/tests and move `HEAD`, resetting achieved assurance. Admit receipts through `rc-receipt.mjs` (`rc-state.mjs transition --admit-receipt`).
6. **AUDITING** — `independent_reviewer` (a fresh-context model different from every artifact contributor) independently reviews the deliverable, recorded checks, relevant rendered evidence, and spec acceptance criteria, returning `contracts/audit-findings.md`. Fix and recheck affected behavior and visuals in `EXECUTING` and obtain re-audit when required. The formal auditor owns findings; a screenshot alone is not proof of functional correctness, and the builder's own inspection is not independent review. Once settled, admit the integrated receipt covering base-to-HEAD with the open finding counts.
7. **AWAITING_REVIEW** — deliver the artifact entry point and `contracts/review-map.md` after integrated receipt admission without a new source commit, documenting supported environments, verification coverage, limitations, candidate identity/digest, and the Cross-Model Audit Ledger. If rendering tools, automated behavioral proof, or an independent reviewer are unavailable, describe the missing evidence and leave the artifact **incomplete** — do not claim completion merely because `rc-receipt.mjs` computes an assurance level or the human acknowledges an `ASSURANCE GAP`. Stop for human approval; opening a candidate for review is not publication or activation.
8. **SHIPPED** — after human approval marks the reviewed candidate ready for use, append the telemetry row with `rc-log.mjs` and close state with `rc-state.mjs close`.

## Exit Gate & Definition of Done

- Behavioral verification ran real checks covering every essential interaction, at least two meaningful input/state variations, an applicable boundary/failure case, and reset/repeat behavior where present (or rendering, resources, and content invariants for static artifacts).
- Real renderer/browser inspection covered intended wide and narrow viewports and important changed states on the final candidate, with observed defects fixed or explicitly documented in `specs/<feature>/artifact-verification.md` alongside candidate source identity and output digest where applicable.
- Explanation claims, calculations, and diagram/state relationships were traced to sources or independently established expected values, distinguishing illustrative simulations from measured data.
- Applicable `verify` checks exit `0`, every receipt and the integrated receipt were `ADMITTED` by `rc-receipt.mjs`, and `independent_reviewer` (different from every contributor) audited in a fresh context with `0` open `Blocker`s.
- Achieved assurance is at least `A2` and all format-specific acceptance criteria are met; if rendering tools, behavioral proof, or independent review were unavailable, the artifact is explicitly reported incomplete (an `ASSURANCE GAP` acknowledgment does not fabricate missing review or rendering proof).
- The artifact index (when used), Review Map, and `rc-log.mjs` telemetry row were completed without adding a post-receipt commit.
