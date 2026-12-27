# Detect independent-review conflicts across provider labels

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

The same underlying versioned model identified by two different provider prefixes qualified as its own reviewer at A3.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Use known provider-qualified model identities or a conservative qualified-suffix conflict test for reviewer eligibility. Retain normalized equality alone when accumulating the contributor roster. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/review-provider-identity/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `tests/rc-state.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- The same underlying versioned model identified by two different provider prefixes qualified as its own reviewer at A3.
- Treating all shared suffixes as identical authors collapses real coauthors and violates DEC-057.

## Acceptance Criteria

1. A single canonical name matched by two qualified labels must not earn an independent review from those labels.
2. Keep both related but distinct coauthors in the roster. Exercise swapped direction, effort suffixes, different versions and genuine independent reviewers.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the identity reproduction, a valid control and the nearest rejected boundary. Keep both related but distinct coauthors in the roster. Exercise swapped direction, effort suffixes, different versions and genuine independent reviewers. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

Both labels go through one pipeline in `scripts/rc-receipt.mjs`: wrappers off the text, run words
(effort, mode, routing and release) off the end in a loop, providers off both ends (each with a
number of its own that follows a complete name), then words and version. `IDENTITY_WORDS` holds every list with its purpose. "/" is read as a path and ":" as an
unordered separator. A word in no list belongs to the model name, so two labels that differ only in
unlisted trailing words are read as different models. The generated test builds spellings from the lists
around the models of the shipped review matrix, so a word added to a list is tested without further work.
