# Investigation of keep update instructions on the inspected installation

## Goal

Keep update instructions on the inspected installation.

## Grounded Facts

- Status passes both selected roots to the update check (adapters/rcstack.sh:421).
- The command printed on an available update discards those roots (adapters/rcstack.sh:876). A two-root fixture inspected the alternate version and previewed an update to the default.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Keep the selected home and runtime in the suggested update command whenever plain update would choose different destinations. Quote both arguments for Bash. A bare update command can synchronize profiles in the wrong runtime.
