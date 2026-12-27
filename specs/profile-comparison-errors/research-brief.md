# Investigation of hidden profile comparison failures

## Goal

Distinguish a legitimate profile difference from an unsuccessful comparison.

## Grounded Facts

- The shell suppresses the diff command status unconditionally (`adapters/rcstack.sh:679`).
- An unreadable profile gave a comparison error on stderr while the wrapper returned success. An isolated comparison utility returning 2 reproduced the same result.

## Constraints

The profile diff contract permits exit 0 for identical or modified readable files only.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Treat the documented difference result as success and propagate actual comparison failures through the profile command. Discarding all nonzero statuses masks read and execution failures.
