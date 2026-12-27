# Investigation of an inaccurate telemetry byte count

## Goal

Make the result of a telemetry append reflect what actually reached the file.

## Grounded Facts

- The appender ignores the return value of the write, then reports the requested byte length (`scripts/rc-log.mjs:184`, `scripts/rc-log.mjs:188`).
- An isolated process limited to 128 bytes reported APPENDED for a 391-byte event. The result could not be parsed. A control with sufficient space retained the complete record.

## Constraints

The append-only contract in §5.4 preserves historical bytes and the CLI distinguishes APPENDED from REJECTED.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Require the returned byte count to match the complete UTF-8 append before reporting success. Report a partial write explicitly and leave existing data untouched. Truncating to an earlier file length can erase another writer's record. Returning the requested length hides the failure.
