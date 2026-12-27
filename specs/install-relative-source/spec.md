# Make source discovery independent of the caller directory search path

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A relative dry-run invocation failed in a valid checkout with CDPATH enabled. The source path contained two lines.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Disable directory-search path effects in source discovery and any helper that captures a physical directory. Keep the calling process environment unchanged. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-relative-source/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A relative dry-run invocation failed in a valid checkout with CDPATH enabled. The source path contained two lines.
- Capturing both directory-search output and pwd can create a path that names no directory.

## Acceptance Criteria

1. The same relative invocation succeeds with CDPATH empty, set to a dot, or pointing at another directory.
2. Check absolute invocation, paths with spaces, and refusal of genuine source overlap.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
