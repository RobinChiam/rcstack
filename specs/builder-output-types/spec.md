# Refuse directory destinations for release assets

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Both advertised asset names could be directories. The builder reported success while placing hidden files inside them, including inside a synthetic source through a directory link.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Preflight both output leaves without following links, reject unsupported types and ensure the final destination is treated as a file path. Recheck at publication. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/builder-output-types/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/build-release.sh` | Approved contract | security_builder |

## Failure Modes

- Both advertised asset names could be directories. The builder reported success while placing hidden files inside them, including inside a synthetic source through a directory link.
- A normal move into a directory can succeed while leaving the advertised asset path unusable.

## Acceptance Criteria

1. Regular and linked directories at either advertised filename must fail without hidden files appearing there.
2. Ordinary output and supported replacement of a matching pair continue to work. Inspect output type, mode and digest after success.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Repeat the isolated fixture with synthetic data and successful controls. Keep actual release destinations, network access and live profiles outside the test. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
