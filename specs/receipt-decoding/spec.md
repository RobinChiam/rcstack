# Reject invalid command encoding before admission

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Invalid UTF-8 in the verification command was replaced during decoding and the altered receipt was admitted.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Require lossless UTF-8 decoding of receipt input from files and stdin. Preserve valid explicitly encoded replacement characters.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-decoding/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Invalid UTF-8 in the verification command was replaced during decoding and the altered receipt was admitted.
- A failed check must preserve files and avoid writing any runtime data.

## Acceptance Criteria

1. Invalid input bytes fail with a structured error on both input channels.
2. The valid control retains its prior result.
3. Repeat the negative case with an alternative spelling and inspect the exact diagnostics.

## Verification Plan

Use the recorded positive and negative controls from the independent challenge. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

`parseReceipt` and `evaluateReceipt` accept bytes and decode them strictly; the direct command passes the
bytes it read. A string is still accepted, but then the caller is responsible for the decoding, so the
state script and the CLI gate must pass bytes to gain the same check for the input they read themselves.
