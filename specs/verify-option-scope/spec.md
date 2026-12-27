# Reject unused and empty verifier arguments

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

An unused schema argument, a valued short help switch and an empty explicit root all returned success.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Reject mode-incompatible, malformed or explicitly empty inputs before selecting a path. A path option given twice, and a root beside an explicit schema, are ignored inputs too. Preserve valid profile, specs and repository modes. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/verify-option-scope/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- An unused schema argument, a valued short help switch and an empty explicit root all returned success.
- Ignoring a supplied path can validate the wrong checkout or silently omit a requested schema.

## Acceptance Criteria

1. Malformed option combinations exit nonzero without reporting a verification pass.
2. Retain ordinary help, default root, both supported argument forms and valid profile overrides.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the cli reproduction, a valid control and the nearest rejected boundary. Retain ordinary help, default root, both supported argument forms and valid profile overrides. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
