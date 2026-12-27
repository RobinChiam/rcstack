# Require a usable legacy profile before suppressing a seed

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A directory with a legacy profile filename caused the installer to promise preservation and suppress the consolidated seed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Refuse incompatible existing shipped or legacy entries before deciding to keep, seed or synchronize profiles. Preserve user-owned contents. Preserve the existing syntax, success mode and data ownership for all valid cases.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/install-legacy-profile-type/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/install.test.mjs`, `adapters/install.sh` | Approved contract | security_builder |

## Failure Modes

- A directory with a legacy profile filename caused the installer to promise preservation and suppress the consolidated seed.
- Presence alone can mistake a directory for a usable profile.

## Acceptance Criteria

1. Ordinary and synchronization previews reject a directory in place of a legacy profile.
2. A valid legacy file still prevents shadowing. Existing consolidated and custom profiles retain their usual treatment.
3. Rejected operations leave prior user data and unrelated fixture files unchanged.

## Verification Plan

Run the isolated dry-run fixture with a separate leading preview flag, an explicit temporary home and before-and-after snapshots. Never activate a machine to reproduce this result. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
