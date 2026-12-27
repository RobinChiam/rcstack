# Investigation of calendar rollover in telemetry statistics

## Goal

Filter statistics from exactly the requested UTC day.

## Grounded Facts

- The date parser accepts any finite parsed day without checking for a change of calendar date (`scripts/rc-cli.mjs:417`).
- Requesting February 29 in a non-leap year gave a successful report for a different cutoff. Leap-day events provided the positive control.

## Constraints

The Phase 2 CLI spec requires YYYY-MM-DD and rejects invalid flags.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Check absolute statistics cutoffs by round-tripping the UTC calendar date. Preserve relative filters and the inclusive lower bound. A finite parsed timestamp alone also accepts calendar rollovers.
