# Investigation of ignored rollback selectors

## Goal

Report invalid command combinations before selecting any profile operation.

## Grounded Facts

- The listing path returns before validating other selectors (`adapters/rcstack.sh:936`). The existing conflict check covers only two selectors (`adapters/rcstack.sh:951`).
- With both --list and --latest the command exited zero and listed backups. Adding a conflicting named profile was silently ignored.

## Constraints

The Phase 2 CLI syntax presents list, latest and a named profile as alternatives.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Validate the mutually exclusive rollback selectors before any listing or recovery. Keep the no-argument listing. Letting the listing branch win silently ignores requests for a particular restore.
