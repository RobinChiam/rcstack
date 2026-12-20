---
name: ship-and-babysit
profile: rcstack-engineering
entry_mode: router_only
default_tier: 2
required_assurance: A2
required_capabilities:
  - primary_builder
  - independent_reviewer
contracts:
  - contracts/spec.md
  - contracts/work-receipt.md
  - contracts/audit-findings.md
  - contracts/review-map.md
---

# Ship and Babysit

Publishes an approved revision, checks its evidence and follows the pull request through CI and review.

## Router-Only Invocation Boundary

> **ROUTER-ONLY:** This playbook MUST ONLY be invoked by `rc-router` (`/rcstack`) after profile selection, risk-tier classification, and live model resolution. Never execute this playbook standalone or bypass `rc-router`.

## Do NOT Use When

- The work has not passed its own playbook's audit and human review — return to that playbook
  (`feature-build`, `bug-root-cause`, `refactor-pinned`, or `security-critical`).
- CI exposes a real defect — use `bug-root-cause`.
- A reviewer asks for new behavior — use `feature-build`.

## Workflow Phases

1. **TRIAGE** — start a separate publication task only after delivery closes. Require a clean
   tree, `rc-state.mjs reconcile` showing no active task, the approved nonempty base..HEAD,
   delivery Review Map, independent findings and admitted integrated receipt. Check the target
   branch, destination and exact head against the user's request. Stop on missing or stale
   evidence. To resume an existing publication, reconcile and continue its saved phase instead.
   Run `rc-state.mjs init` for `ship-and-babysit` with `--base-sha <approved-base>` and
   `--tier` at least the delivery tier and 2, with `--required-assurance` at least the delivery
   floor and A2. Never reopen terminal delivery. For unchanged Tier 3 work initialize directly
   at T3/A3. Recheck original spec sign-off, hardened evidence and cross-family audit.
   Stop before any edit to a Tier 3 delivery and route through `security-critical` with fresh
   sign-off. Never downgrade or escalate again just to re-admit unchanged evidence.
2. **RESEARCHING and PLANNING** — follow both transitions. Check the approved spec against
   `contracts/spec.md`, inspect the range, CI and destination, and retain every stricter
   delivery condition. Identify all contributors and confirm reviewer eligibility.
3. **EXECUTING and VERIFYING** — inspect for debug output or generated noise without editing
   by default. Run canonical verify on the pinned head and confirm the acceptance criteria.
   For unchanged work, never invent a commit or a new receipt. In `AUDITING`, check the
   original fresh `contracts/audit-findings.md` against the exact range, verified head and
   eligible reviewer. Stop on a failed check or mismatch. Revalidate and re-admit the
   original integrated `contracts/work-receipt.md` via `rc-state.mjs transition --admit-receipt`
   with the original `--audit <file>` and independently supplied `--contributor` for each
   author (the `rc-receipt.mjs` gate). A prior assurance label alone is insufficient.
4. **Changed candidate** — any edit invalidates approval. For authorized cleanup or a CI nit,
   work in `EXECUTING` (return there first if already verifying, auditing or reviewing).
   The `primary_builder` commits a scoped slice. In `VERIFYING` rerun checks and admit the
   slice receipt. In `AUDITING` obtain a fresh full-range audit from
   the eligible `independent_reviewer` and admit the new integrated receipt. Regenerate the
   Review Map and obtain fresh approval. Stop and route changed behavior or Tier 3 work back
   through `rc-router` before editing. Preserve active state under its prerequisite rules.
5. **AWAITING_REVIEW** — present the publication Review Map per `contracts/review-map.md`.
   Require explicit human authorization for the exact head, destination and action before
   pushing or opening a PR. Recheck for drift before each action. Use the Review Map verbatim
   as the PR body. Triage CI and comments, retry flaky checks only when permitted, and use
   step 4 for any change. Do not publish below the required floor.
   Push permission alone never authorizes a merge.
6. **SHIPPED** — after confirming the approved PR head passed CI and was merged, transition
   the publication task on its original branch and pinned head. Append one publication row
   with `rc-log.mjs` and close with `rc-state.mjs close`. Never log delivery a second time.
   Record the published range's authors in `builders` and verified auditor in `reviewers`.
   Count only publication findings. Leave `audit_accepted` and `audit_dismissed` empty when
   no new audit ran.

## Exit Gate & Definition of Done

- The approved revision passed canonical verify and CI and the PR was merged.
- The integrated receipt for the exact published range was `ADMITTED` by `rc-receipt.mjs`.
  All new changes were receipted and independently audited with zero open Blockers.
- The effective assurance floor holds. A delivery gap cannot authorize publication.
- The PR body is the Review Map. Every external action had explicit authorization.
- One publication event was logged and its state closed.
