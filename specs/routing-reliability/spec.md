# Phase one — routing reliability

## Problem Statement

A user should be able to investigate a question without writes, resume work on another device and publish an approved revision without losing evidence or silently authorizing new work.

## Non-Goals

No new skills, playbooks, queues, state fields, validators, activation or release. Keep the current CLI flags and receipt schema. Audit matching, author tracking and explicit consent remain workflow duties.

## Data Shapes & Interfaces

Retain the chat plan (DEC-040). Use the existing audit metadata, Review Map and integrated receipt to identify exactly which range was approved. Publication is separately authorized and revalidates that evidence. The CLI projects effective gates using the existing registered exception.

## Non-Overlapping File Slices

| Slice | Owns | Depends on | Capability |
| --- | --- | --- | --- |
| S0 | `specs/routing-reliability/**`, `specs/initialization-build/spec.md`, `docs/decisions.md` | None | architect_blueprint |
| S1 | `scripts/rc-cli.mjs`, `tests/rc-cli.test.mjs` | S0 | primary_builder |
| S2 | `skills/rc-router/SKILL.md`, `skills/rc-router/playbooks/engineering/{feature-build,bug-root-cause,refactor-pinned,garden-maintenance,ship-and-babysit}.md`, `skills/rc-router/playbooks/research/behavior-to-spec.md`, `contracts/{audit-findings,work-receipt,review-map}.md`, `tests/verify.test.mjs`, `tests/rc-state.test.mjs`, `README.md`, `CHANGELOG.md` | S0 | primary_builder |

## Failure Modes

Prevent duplicate closeout, stale approval, nested writers, incomplete review ranges, fallback after refusal and write-producing diagnostics. Stop when missing evidence cannot be recovered. Retain the original risk and all stronger requirements.

## Acceptance Criteria

| ID | Trial and expected outcome |
| --- | --- |
| 01 | After delivery closes, authorize publishing the pinned range separately. Recheck an unchanged candidate without an empty commit or new receipt. Retain T3/A3 for unchanged protected work. Any changed candidate needs new review and approval. |
| 02 | Default or explicit T1 Socratic route reports A0 and no verify. Escalated routes and other T1 playbooks retain their gates. |
| 03 | A commit after review invalidates verification and audit coverage. Require a fresh matching range before admitting audit counts. |
| 04 | A mid-analysis prerequisite preserves the blocked task. A follow-up waits for closeout. A changed classification cannot open competing state. |
| 06 | An acknowledged disclosure permits inspection only. Require explicit human acceptance to ship an allowed gap without increasing assurance. |
| 07 | A committed brief's author cannot review that range. A read-only helper remains eligible subject to all other restrictions. |
| 08 | Check consequential assumptions on a single task as well as on a plan. Clear requests proceed without extra questions. |
| 13 | On a new device recover the true base, blockers and decisions or pause. A new independent task uses its own base. |
| 14 | A chat-only multi-file investigation is T0/A0. No speculative verify command, state mutation or persisted report. |
| 15 | Distinguish refusals, availability, configuration and missing capabilities. Never shop a refusal across models. |

## Verification Plan

Run the verifier after each slice, targeted CLI and instruction contract tests, then all three repository gates at the final head. Walk the scenarios above in independent review. Do not publish, activate or modify the real machine to test these paths.
