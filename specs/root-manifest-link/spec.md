# Reject a linked dependency manifest without reading its target

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A root dependency manifest failed as a regular file but passed when linked to the same bytes.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Validate the manifest entry type before reading it. If present, require a regular file and refuse links, pipes and directories. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/root-manifest-link/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/verify.test.mjs`, `scripts/verify.mjs` | Approved contract | security_builder |

## Failure Modes

- A root dependency manifest failed as a regular file but passed when linked to the same bytes.
- Treating an unsafe existing manifest as absent drops a required check.

## Acceptance Criteria

1. Linked and nonregular manifests fail without reading outside bytes.
2. A missing manifest and a valid zero-dependency manifest still pass. Custom top-level entries stay outside the owned scans.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the package-link reproduction, a valid control and the nearest rejected boundary. A missing manifest and a valid zero-dependency manifest still pass. Custom top-level entries stay outside the owned scans. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
