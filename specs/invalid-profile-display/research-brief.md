# Investigation of report unusable selected profile entries

## Goal

Report unusable selected profile entries.

## Grounded Facts

- The shell skips unusable local entries (adapters/rcstack.sh:273).
- A directory in place of the main profile blocks routing but leaves status and list advertising the shipped profile.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Report an unavailable selection when a present non-link local entry blocks a needed domain. Preserve local main precedence and the existing link exclusion policy. Skipping an invalid high priority entry hides a routing failure.
