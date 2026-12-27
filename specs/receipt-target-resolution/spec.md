# Resolve the actual Git checkout named by the operator

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A path with a linked directory followed by a parent step selected a different clean sibling from the dirty checkout that Git opened for the supplied path.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Resolve the target with physical filesystem semantics before constructing normalized paths, or reject an ambiguous spelling. Use the same identity for Git, audit roots and the CLI final checks. Keep diagnostics actionable and preserve the existing interfaces except where this proposal explicitly narrows accepted input.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-target-resolution/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `tests/rc-cli.test.mjs`, `scripts/rc-receipt.mjs`, `scripts/rc-cli.mjs` | Approved contract | security_builder |

## Failure Modes

- A path with a linked directory followed by a parent step selected a different clean sibling from the dirty checkout that Git opened for the supplied path.
- Normalizing dot segments before filesystem resolution can prove coverage of a different checkout.

## Acceptance Criteria

1. Gate and direct admission must reject when the physical target is dirty, even if a lexical sibling at the same commit is clean.
2. Exercise an ordinary subdirectory, a linked worktree and a plain path containing a parent step.
3. A rejection leaves every unrelated file and the last committed task history unchanged.

## Verification Plan

Extend the existing suite with the repo-link-parent reproduction, a valid control and the nearest rejected boundary. Exercise an ordinary subdirectory, a linked worktree and a plain path containing a parent step. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

The target is resolved physically, as git opens it; paths through directory aliases stay valid. This
slice covers `scripts/rc-receipt.mjs` and `tests/rc-receipt.test.mjs`. `scripts/rc-cli.mjs` still
normalizes `--repo` before it starts the receipt gate, so criterion 1 holds for direct admission now
and for `rcstack gate` once that file passes the supplied path through in its own slice.
