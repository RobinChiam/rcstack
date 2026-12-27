# Check complete parent segments in runtime containment

Tier 3 design, signed off in DEC-103 and implemented under DEC-114.

## Problem Statement

A child directory named ..sandbox was classified as outside the target. Initialization put task state in the target tree.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Distinguish a complete parent component from a name merely starting with two dots. Check resolved existing ancestors and the intended missing suffix before any mkdir. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

Only a relative path that is `..` or starts with a whole `..` segment leads out of the target. The
paths compared are already resolved as far as they exist, with the missing suffix appended, so a
link into the target is covered as well.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-runtime-containment/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- A child directory named ..sandbox was classified as outside the target. Initialization put task state in the target tree.
- A string prefix test mistakes valid child names for traversal.

## Acceptance Criteria

1. Reject a direct or nested two-dot-prefixed child before creating the runtime.
2. A sibling outside the target remains usable. Verify the complete target status stays unchanged after refusal.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the dot_directory reproduction, a valid control and the nearest rejected boundary. A sibling outside the target remains usable. Verify the complete target status stays unchanged after refusal. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
