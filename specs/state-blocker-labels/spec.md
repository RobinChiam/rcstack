# Keep user blockers separate from internal suspension markers

Tier 3 design, signed off in DEC-103 and implemented under DEC-110.

## Problem Statement

A user blocker beginning with the internal suspension label remained listed while the task reached SHIPPED.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reserve the internal tag for an actual transition to BLOCKED. Reject ambiguous new input or escape it reversibly, and count all blockers outside that phase. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

New `--blocker` text that starts with the tag is a `USAGE` error, except as the reason for entering
`BLOCKED`. A return from `BLOCKED` removes the only tagged entry. When an older record holds several,
all are kept as open blockers until `--resolve-blockers`, because nothing says which is the marker.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-blocker-labels/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A user blocker beginning with the internal suspension label remained listed while the task reached SHIPPED.
- Classifying arbitrary free text by a prefix can erase unresolved work on resume or skip it at the review gate.

## Acceptance Criteria

1. Reject review or reject the ambiguous input while preserving a valid user blocker until explicit resolution.
2. An ordinary suspension still returns to the recorded phase. Verify a prior user blocker survives that round trip.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the blocker_prefix reproduction, a valid control and the nearest rejected boundary. An ordinary suspension still returns to the recorded phase. Verify a prior user blocker survives that round trip. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
