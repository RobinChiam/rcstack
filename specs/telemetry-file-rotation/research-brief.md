# Investigation of telemetry corruption during rotation

## Goal

Keep a complete JSONL record when a log is replaced around an append.

## Grounded Facts

- The appender reads the last byte, closes the reader and opens the pathname again for writing (`scripts/rc-log.mjs:165`, `scripts/rc-log.mjs:182`).
- Replacing the log between those opens joined two valid JSON objects on one line. The independent run reproduced corruption on all three replacements without a final newline and none of three controls with one.

## Constraints

Section 5.4 calls for one compact JSONL event. DEC-068 requires an accurate byte count without truncating existing data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Read the tail from the same regular file descriptor used for append, retaining the single data write and exact byte-count check. Reopening by name can pair a separator decision from one file with the contents of another.
