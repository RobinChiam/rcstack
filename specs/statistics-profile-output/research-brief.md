# Investigation of include profile counts in plain statistics

## Goal

Include profile counts in plain statistics.

## Grounded Facts

- Statistics already calculates a per-profile breakdown (scripts/rc-cli.mjs, cmdStats).
- The text view reports tiers without profiles despite specs/rcstack-cli/phase-2/spec.md:52.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Print nonempty per-profile counts in the text statistics summary alongside the tier counts. Without the breakdown a user must reconstruct profile counts manually.
