# Read digest results independently of temporary path spelling

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A literal backslash in a valid temporary pathname changed the digest utility output prefix. Both the builder and the standalone installer rejected valid bytes.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Compute the digest from the file byte stream without a filename in the output. Require a successful utility result and exactly the expected digest grammar in each supported backend. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/release-digest-output/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh`, `adapters/release-install.sh` | Approved contract | security_builder |

## Failure Modes

- A literal backslash in a valid temporary pathname changed the digest utility output prefix. Both the builder and the standalone installer rejected valid bytes.
- Splitting a filename-bearing utility display can retain its filename escape prefix as part of the digest.

## Acceptance Criteria

1. Ordinary and backslash-containing temp directories yield identical digest values for the same bytes.
2. Keep damaged bytes and tool failures rejected, with isolated path, whitespace and fallback checks.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
