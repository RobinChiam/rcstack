# Recognize a single receipt after prose

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

Leading prose that begins with a brace can prevent a valid fenced receipt from being parsed.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Recognize a single supported fence after ordinary prose while keeping malformed raw JSON and ambiguous mappings rejected.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/receipt-prose-prefix/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-receipt.test.mjs`, `scripts/rc-receipt.mjs` | Approved contract | security_builder |

## Failure Modes

- Leading prose that begins with a brace can prevent a valid fenced receipt from being parsed.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. The same valid fenced mapping is accepted after either prose prefix.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

Text that begins with a brace and is valid JSON is still read whole. Otherwise the first receipt fence is
used only when its block names a receipt field, the text before it names none, and nothing else in the
document names an evidence field. Any other case keeps the "not valid JSON" rejection, because the
text may be a broken raw receipt. The rule of one receipt per document applies unchanged.
