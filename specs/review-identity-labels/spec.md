# Exclude opaque identifiers and numbered placeholders from reviewer evidence

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A synthetic UUID or an unknown label with a numeric suffix passed as a versioned reviewer.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Check opaque IDs and the meaningful label after stripping effort and version metadata. Reject known placeholders even if digits were appended. Apply the same admission rule to reviewer and contributors. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/review-identity-labels/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- A synthetic UUID or an unknown label with a numeric suffix passed as a versioned reviewer.
- The presence of both letters and digits alone does not establish a meaningful model name.

## Acceptance Criteria

1. Reject numbered placeholders, empty identities and bare UUIDs before any new credit or state write.
2. Keep valid versioned labels, meaningful provider qualifiers and distinct model versions. Confirm old task history can still be inspected safely.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the uuid reproduction, a valid control and the nearest rejected boundary. Keep valid versioned labels, meaningful provider qualifiers and distinct model versions. Confirm old task history can still be inspected safely. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The rule runs in receipt admission, after the existing format checks, for the reviewer and both rosters.
`validateContributors` and `validateAuditObject` are also used to read stored task state, so they are
unchanged and old history stays readable. An identifier is refused even beside a model name: leaving
it in the label would add its digits to the version that the overlap check compares.
Identifiers that begin with a letter and are not hexadecimal are not recognized, and role labels such
as "reviewer 1" stay valid.
A label also needs a word outside the `IDENTITY_WORDS` lists of providers, efforts, modes, tags and
tiers, so a bare version or "high 1" is refused. Names such as "Google Flash 4", which the overlap check
reads as the maker's family, must state that family to be admitted.
