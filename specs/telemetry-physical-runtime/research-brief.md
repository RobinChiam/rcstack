# Research brief for preserve the selected runtime through directory aliases

## Goal

A linked directory and parent component sent telemetry into a different installation.

## Grounded Facts

- The logger and statistics use lexical normalization before filesystem resolution. Only the neighboring runtime contained the new row.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Should nonexisting path components before a parent segment be rejected for both commands?

## Recommended Approach

Resolve the existing runtime prefix physically before appending child components in both commands. Refuse ambiguous missing ancestors. Leaving the current behavior in place preserves the reproduced inconsistency.
