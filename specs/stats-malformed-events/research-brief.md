# Investigation of unreliable telemetry summaries

## Goal

Keep statistics usable when one line is malformed without assigning credit to it.

## Grounded Facts

- The statistics reader checks only timestamp type and an array of builders before incrementing totals (`scripts/rc-cli.mjs:467`). Reviewer iteration and numeric conversion occur after the totals change (`scripts/rc-cli.mjs:500`).
- A row with two fields counted as a successful run. A reviewers object interrupted the whole summary. A malformed count became null in output.

## Constraints

The Phase 2 CLI spec requires line warnings and continued processing. DEC-017 requires historical degraded records to remain readable and never supply reviewer credit.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Check each telemetry event before counting it. Report malformed input by line, continue with valid events and preserve historical degraded rows without independent reviewer credit. Checking only two fields can count incomplete data or abort an entire report when a later field has the wrong type.
