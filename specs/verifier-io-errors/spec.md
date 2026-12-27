# Fail closed on unreadable owned files and directories

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Removing read access from a malformed decisions file or the root directory converted validation failures to success.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Distinguish a missing optional input from inspection failure. Collect an actionable failure on unreadable required inputs and owned directory listings. Avoid extra reads of custom root entries. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/verifier-io-errors/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- Removing read access from a malformed decisions file or the root directory converted validation failures to success.
- An empty list or null value on every filesystem error hides files and skips required checks.

## Acceptance Criteria

1. An unreadable decisions file and unlistable root cannot yield PASS.
2. Run as an unprivileged account with temporary permissions restored after the check. Extra custom root contents remain uninspected.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the skip-read and skip-list reproduction, a valid control and the nearest rejected boundary. Run as an unprivileged account with temporary permissions restored after the check. Extra custom root contents remain uninspected. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
