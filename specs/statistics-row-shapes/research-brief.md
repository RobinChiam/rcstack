# Investigation of reject malformed participant lists before comparing entries

## Goal

Reject malformed participant lists before comparing entries.

## Grounded Facts

- The row validator invokes the shared schema checker before counting at scripts/rc-cli.mjs:427.
- The schema checks item uniqueness before checking scalar item types at scripts/verify.mjs:697.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Reject non-string participants before schema equality checks in statistics. Keep schema validation for every remaining row and preserve per-line diagnostics. Comparing nested values before checking participant types can interrupt the report.
