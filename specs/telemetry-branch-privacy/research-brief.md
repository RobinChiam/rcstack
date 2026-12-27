# Investigation of filesystem paths in branch fields

## Goal

Reject accidental local paths before a branch label reaches a log.

## Grounded Facts

- The event description excludes absolute paths, but the branch field accepts any non-whitespace string within its length bound (`contracts/telemetry-event.schema.json:5`, `contracts/telemetry-event.schema.json:41`).
- The logger accepted a synthetic absolute filesystem path as the branch and appended it to an isolated file. The repository field already refuses that input.

## Constraints

The telemetry contract forbids absolute paths and AGENTS.md prohibits personal data in telemetry.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Reject absolute branch paths for both supported path syntaxes in the logger, without echoing them in diagnostics. A generic non-whitespace check accepts paths and rejecting all separators excludes ordinary feature branches.
