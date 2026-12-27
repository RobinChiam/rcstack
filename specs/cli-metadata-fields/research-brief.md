# Investigation of misreported installation metadata

## Goal

Display the selected installation's actual version, origin and commit, or a clear invalid metadata result.

## Grounded Facts

- The metadata reader emits empty tab-separated fields for missing keys (`adapters/rcstack.sh:94`). The consumers split the output on whitespace (`adapters/rcstack.sh:243`, `adapters/rcstack.sh:320`, `adapters/rcstack.sh:425`).
- With no commit identifier, doctor printed source false and commit local, then passed all eight checks. The same malformed record was also presented as installed by status and version.

## Constraints

The Phase 1 CLI spec requires non-symlink metadata with version, commit and source. Valid local source copies without a Git revision use the existing unknown marker.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Check required metadata fields and their record delimiters before emitting the shell representation. Reject malformed input consistently across metadata consumers. Testing for empty fields after shell splitting cannot recover positions lost when adjacent tabs collapsed.
