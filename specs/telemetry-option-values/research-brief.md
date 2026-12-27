# Investigation of telemetry writes after malformed flags

## Goal

Ensure malformed path arguments cannot cause an unintended write.

## Grounded Facts

- The parser takes the next token as a value regardless of its shape (`scripts/rc-log.mjs:211`). An empty string is accepted as the output directory (`scripts/rc-log.mjs:260`).
- An isolated run with a missing file argument wrote 391 bytes to a file named --dry-run. An empty directory argument wrote telemetry in the caller's directory.

## Constraints

The system spec §1.C keeps telemetry out of target repositories. The logger contract requires validation before append and supports a no-write preview.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Require nonempty telemetry option values and refuse to consume another long option as a separate value. Keep explicit relative paths valid. Allowing arbitrary empty or option-like tokens can turn a preview into a write.
