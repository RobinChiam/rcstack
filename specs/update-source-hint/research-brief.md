# Investigation of keep the selected repository in update instructions

## Goal

Keep the selected repository in update instructions.

## Grounded Facts

- The source is parsed independently of the installation path at adapters/rcstack.sh:779.
- Two local release files described different repositories but produced equivalent next commands at adapters/rcstack.sh:876.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Include the selected nondefault repository in the suggested update command alongside required directory options. Dropping the explicit source selects the default repository on the next invocation.
