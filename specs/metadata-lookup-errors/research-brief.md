# Investigation of distinguish inaccessible metadata from an absent installation

## Goal

Distinguish inaccessible metadata from an absent installation.

## Grounded Facts

- The missing-file branch uses a shell existence test at adapters/rcstack.sh:88.
- An inaccessible parent hid newer metadata during a preview.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Only a missing metadata path can report no installed version. Treat permission and path lookup errors as invalid metadata. Assuming every failed lookup means absence can permit an unintended downgrade.
