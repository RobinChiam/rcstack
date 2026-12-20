# Phase 3 — deterministic enforcement

**Approved for Tier 3 implementation on 2026-12-20.** Base `d0bfb5a`. See [research and threat model](research-brief.md).

## Problem Statement

The router currently compares review metadata by instruction. The receipt gate can award A2/A3 from integers alone. A new session cannot reliably see a degraded run, and an acknowledgment for inspection can be repeated at shipping. Enforce consistent evidence on every admission path while keeping prior history readable.

## Non-Goals

No remote service, automatic state sync, new dependency, signing system, provider calls, command replay, automatic activation or push. The gate validates declared evidence. The human and orchestrator still establish actual authorship, independent execution, consent and playbook-specific eligibility.

## Data Shapes & Interfaces

### 1. Receipt and audit boundary

- Keep the 11-field Work Receipt format. Add optional `--audit <file>` for a strict JSON record supplied separately to receipt validation, state transition with receipt admission and CLI gate receipt mode. Preserve receipt stdin. Reject conflicting or unconsumed flags, malformed metadata, unknown fields and mismatched evidence. Never run strings from evidence.
- The reviewer returns a machine-readable summary alongside the existing human findings. Version 1 fields are `schema_version` (1), `base_sha`, `head_sha`, `verified_head` (full commit IDs), `contributors` (nonempty unique model identity list), `reviewer` (one identity), `fresh_context` (true), `verdict` (APPROVE or CHANGES_REQUESTED), `audit_blockers`, `audit_majors` (nonnegative safe integers) and `cross_family` (boolean attestation). Bind it to the receipt's resolved range and verification head. Require matching counts and consistent verdict. Require an approved review with zero blockers for A2. A3 additionally requires hardened evidence, zero majors and affirmative cross-family evidence. Keep stronger playbook gates.
- Add repeatable `--contributor <identity>` on the same admission paths. Require an independently supplied roster with audited submissions. Compare it as a set against the audit, including authors of committed specs, evidence and repairs. Use existing model matching plus recognized effort suffix normalization for this comparison. Reject ambiguous, empty or duplicate identities, missing known authors, and reviewer overlap. Track declared slice contributors in active state so a later integrated submission cannot silently shrink the roster. The router supplies all authors even for a previously closed publication range. Read-only helpers are outside the roster.
- Absent audit evidence, a valid old receipt remains inspectable and scores at most A1, even with numeric counts. Do not present unvalidated counts as independent findings. Invalid supplied evidence is rejected rather than ignored. A valid slice may refer to an ancestor but never sets task assurance. The explicit CLI gate must check current HEAD when claiming current coverage. Only the full base through current HEAD sets integrated assurance. Require fresh evidence after a change. Re-admitting unchanged publication evidence uses the original nonempty range, roster and audit.
- Keep audit inputs outside the target tree. Read a bounded regular file once, reject symlinks and unsafe inputs, and validate against current Git under the existing state lock. Store only the validated summary needed to reconstruct coverage in local shadow history. No raw prompts, credentials, personal data, provider connection IDs or machine paths.

### 2. State, degradation and migration

- Extend committed task state to version 2. Record aggregate contributors, verified audit summary when present, `degraded_single_harness`, a bounded reason code and gap disposition. Support `--degraded-reason <code>` on init and transition (single harness, no independent reviewer, or unknown legacy provenance). Show and reconcile expose effective status without writes. Preserve it through blocking, escalation, restart and revision conflicts.
- A degraded task cannot exceed A1. Reject contradictory degraded plus audited input. Recovery requires an explicit `--restore-review` transition with fresh valid integrated evidence for the exact current range. Never clear degradation on availability alone. Do not let a downgrade, stale receipt or new HEAD retain audit credit or prior gap consent.
- Read valid version 1 states without rewriting history. Preserve base, goal, phase, prior escalation, blockers, receipts and revision. Mark unverifiable old audit credit as historical and cap effective active assurance at A1 pending revalidation. Expose the original level and reason. Upgrade on the next successful locked mutation only. Keep terminal history readable and closable without fabricating new assurance. Unknown versions fail closed. Explain the older runtime's inability to read v2 and the rollback implications before activation.

### 3. Gap authorization and closeout

- Retain `--ack-assurance-gap` only for disclosure entering AWAITING_REVIEW below floor. It cannot authorize SHIPPED. Require distinct `--accept-gap-for <full-head-sha>` and `--gap-reason <code>` for permitted below-floor shipping after explicit human acceptance. Bind to the previously disclosed base, head, required and achieved levels, missing evidence and expected revision. Reject stale decisions, changed levels, missing disclosure, contradictory flags, dirty trees and unresolved blockers. Return changed work to execution and review.
- Record the disposition without identity or transcript. Preserve the actual level and report `overridden: true` for accepted gaps. State and receipt gate checks must still fail an unmet minimum. No consent overrides mandatory independent review, open audit blockers, Tier 3 sign-off or other non-waivable requirements. Acknowledgment records an operator assertion, not proof of human identity.
- Update router and CLI guidance, Review Map, receipt and audit contracts and publication instructions together. Maintain legacy telemetry readability and existing degraded restrictions. Record new decisions before changing checks. Keep protected state and receipt scripts as the only state mutation and receipt assurance authorities.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| S0 design | `specs/deterministic-enforcement/**` | none | architect_blueprint |
| S1 policy | `specs/initialization-build/spec.md`, `docs/decisions.md`, `contracts/audit-findings.md`, `contracts/work-receipt.md`, `contracts/review-map.md` | approved S0 | security_builder |
| S2 receipt trust boundary | `scripts/rc-receipt.mjs`, `tests/rc-receipt.test.mjs` | S1 | security_builder |
| S3 state and consent boundary | `scripts/rc-state.mjs`, `tests/rc-state.test.mjs` | S2 | security_builder |
| S4 command integration | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | S3 | security_builder |
| S5 operator guidance | `skills/rc-router/SKILL.md`, `skills/rc-router/playbooks/engineering/ship-and-babysit.md`, `README.md`, `CHANGELOG.md`, `tests/verify.test.mjs` | S4 | security_builder |

The protected paths are the receipt classifier and state writer in S2/S3. Keep intermediate changes together for integration testing where the protocol spans slices. Preserve every existing negative test and update positive fixtures to provide genuine required fields. No special cases for tests or old inputs.

## Failure Modes

| Misuse | Required response |
| --- | --- |
| Old counts, absent proof or a different verified commit | Cap missing evidence at A1. Reject mismatched evidence. |
| Omitted known contributor, reviewer alias or stale verdict | Reject before state mutation. |
| Reused disclosure or changed HEAD during acceptance | Refuse shipping. Require a current review. |
| Restart or escalation with degraded state | Keep the cap until explicit validated recovery. |
| Malformed input, symlink, competing writer or failed commit | Fail closed and preserve the last committed state. |
| Publication of unchanged work or later correction | Revalidate the original exact evidence or require fresh verification and audit. |

## Acceptance Criteria

1. CLI, direct receipt and state admission agree on evidence eligibility and cannot award A2/A3 from counts alone.
2. Valid A2 and A3 fixtures reach their exact levels. Contributor overlap, missing declarations, stale evidence and invalid inputs are covered by rejection tests.
3. Current integrated evidence alone changes assurance. Degraded state persists and recovery is explicit.
4. Disclosure permits inspection only. Acceptance is revision-specific and never raises assurance. Mandatory gates survive every flag combination.
5. Legacy reads are mutation-free. Successful upgrades preserve history and are atomic under contention and rollback.
6. Documentation and worked commands distinguish mechanical validation from human and harness attestations. A clean independent cross-family audit covers the verified final revision.

## Verification Plan

- Mechanical: `node scripts/verify.mjs` and `bash adapters/install.sh --dry-run`.
- Behavioral: `node --test tests/*.test.mjs`, including direct and CLI file/stdin parity, positive and negative evidence fixtures, unchanged publication and stale-head recovery.
- Hardened: exercise malformed and oversized records, path substitution, normalized identity collisions, unknown versions, stale revisions, concurrent writers, interrupted commits and replayed or contradictory gap flags in isolated temporary repositories. Check rejected writes leave committed bytes unchanged. Verify receipt commands are never executed.
- Independent reviewer receives the approved spec, repo rules and complete range in fresh context. Zero open Blockers or Majors. Test the candidate scripts only in temporary homes and use the installed runtime for this development task. Do not activate or push.
