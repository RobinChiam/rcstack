# Preserve mandatory Tier 1 verification

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An ordinary activity missing verification passed when its profile disabled the flag or when the unrelated identifier verifyLater appeared.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Pin mandatory verification in ordinary Tier 1 profiles. Match a real verification instruction in the workflow or exit section without accepting substrings in unrelated names. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/mandatory-tier-verification/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- An ordinary activity missing verification passed when its profile disabled the flag or when the unrelated identifier verifyLater appeared.
- Treating the flag or an isolated identifier as sufficient permits an additional verification exemption.

## Acceptance Criteria

1. An ordinary Tier 1 activity must fail if its profile disables verification or its only mention is part of an identifier.
2. The registered Socratic default keeps its A0 exemption. Other gates still apply and higher tiers restore verification.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the tier-flag and tier-mention reproduction, a valid control and the nearest rejected boundary. The registered Socratic default keeps its A0 exemption. Other gates still apply and higher tiers restore verification. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
