# Investigation of missing and nonregular telemetry input

## Goal

Report zero runs only for genuinely absent or empty telemetry.

## Grounded Facts

- The statistics reader checks existence before inspecting the leaf and immediately reads its bytes (`scripts/rc-cli.mjs:478`).
- Using a regular file as the runtime directory or removing directory access produced a successful zero-run report. A named pipe waited indefinitely for a writer.

## Constraints

The Phase 2 CLI contract distinguishes missing telemetry from unreadable telemetry and reports malformed lines separately.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Preserve filesystem errors when inspecting telemetry and distinguish genuine absence from nonregular or unreadable inputs. Keep the existing no-follow rule on the final name. A boolean existence check reports some filesystem failures as an empty log.
