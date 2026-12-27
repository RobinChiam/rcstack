# Preserve the selected runtime through directory aliases

Proposed Tier 3 design, awaiting human sign-off. This branch changes no runtime behavior.

## Problem Statement

A linked directory and parent component sent telemetry into a different installation.

## Non-Goals

No machine activation, changes to target repositories, new dependencies or changes to existing history. Keep the change within the boundary below.

## Data Shapes & Interfaces

Resolve the existing runtime prefix physically before appending child components in both commands. Refuse ambiguous missing ancestors.

## Non-Overlapping File Slices

| Work | Files | Depends on | Capability |
| --- | --- | --- | --- |
| Proposal | `specs/telemetry-physical-runtime/**` | Confirmed reproduction | architect_blueprint |
| Contract and decision | `specs/initialization-build/spec.md`, `docs/decisions.md` | Human sign-off | security_builder |
| Regression and behavior | `tests/rc-log.test.mjs`, `tests/rc-cli.test.mjs`, `scripts/rc-log.mjs`, `scripts/rc-cli.mjs` | Approved contract | security_builder |

## Failure Modes

- A linked directory and parent component sent telemetry into a different installation.
- A rejected operation must leave existing data and the working tree unchanged.

## Acceptance Criteria

1. The physically selected runtime must contain the row and the sibling must remain untouched.
2. The corresponding successful control retains its output and exit code.
3. The CLI must preserve existing error reporting and must not mutate unrelated files.

## Verification Plan

Repeat the observed case and its control using the same inputs, checking status, output and prior bytes. Extend only the named suites and record failing and passing results. Run `node scripts/verify.mjs`, `node --test tests/*.test.mjs` and `bash adapters/install.sh --dry-run` when authorized. The full suite includes fixture promotions that are outside this audit's authorization. A fresh cross-family review must cover the full verified range with zero open Blockers and Majors.

## Implementation Note

This change covers `scripts/rc-log.mjs` only, so the plan is adapted. If the logger alone resolved an ambiguous path physically, `stats`, which still resolves it by text, would read the neighboring installation, and the two would no longer agree (DEC-072). The logger therefore refuses a path whose `..` follows a link or a missing directory to another place, as `doctor` and `uninstall` do (DEC-230, DEC-235). Criterion 1 holds as follows: the neighbor stays untouched, and the row reaches the physically selected runtime once its direct path is given. Accepting such a path would need `scripts/rc-cli.mjs` to change in the same step.
