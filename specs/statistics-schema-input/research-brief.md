# Investigation of bound statistics schema reads

## Goal

Bound statistics schema reads.

## Grounded Facts

- The regular file helper guards routing and telemetry reads (scripts/rc-cli.mjs:63).
- The schema load bypasses that helper (scripts/rc-cli.mjs:505). A named pipe blocked even a zero-byte log.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Read the statistics schema with the existing regular file helper. Propagate inspection errors through the CLI error contract. Opening a pipe without a writer can leave an automated summary waiting indefinitely.
