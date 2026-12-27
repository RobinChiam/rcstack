# Align command limits across receipt consumers

Tier 3 design, signed off in DEC-103 and implemented under DEC-120.

## Problem Statement

Receipt admission and gate accepted a 301-character verification command but state rejected it.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Use a bounded display summary without changing admitted evidence or silently dropping the command.

The receipt contract, the receipt script and `rcstack gate` set no length for `verify_cmd` or `slice`,
so state sets none either. The receipt entry shows up to 300 characters as before. Longer text is cut
there and marked with the length and the first 16 digits of the SHA-256 of the exact original.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/state-command-length/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-state.test.mjs`, `scripts/rc-state.mjs` | Approved contract | security_builder |

## Failure Modes

- Receipt admission and gate accepted a 301-character verification command but state rejected it.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. All consumers agree on both length boundary cases.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.
