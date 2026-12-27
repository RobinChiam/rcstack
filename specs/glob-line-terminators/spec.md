# Match complete path segments in recursive globs

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A recursive wildcard missed a filename containing a newline even though a single-segment wildcard matched it.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Match all filename characters in a recursive wildcard, including line terminators. Retain anchored, component-aware matching for the other wildcard forms. A wildcard that is followed by another one in the same pattern settles for its shortest match, so that several wildcards cannot multiply the time. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/glob-line-terminators/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A recursive wildcard missed a filename containing a newline even though a single-segment wildcard matched it.
- A normal regular-expression dot can leave a valid path outside a protected pattern.
- A pattern with five stars takes 22 seconds against a name of 250 characters, because every split between them is tried.

## Acceptance Criteria

1. The recursive and single-component patterns agree for a direct child containing a newline.
2. Exercise nested paths, zero directories, separators and literal metacharacters. Invalid scope syntax must stay rejected.
3. Several wildcards against a long path finish in linear time, with the result that trying every split gives.
4. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the glob reproduction, a valid control and the nearest rejected boundary. Exercise nested paths, zero directories, separators and literal metacharacters. Invalid scope syntax must stay rejected. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
