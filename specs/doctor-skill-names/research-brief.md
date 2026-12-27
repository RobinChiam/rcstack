# Investigation of false positives in the installed skills roster

## Goal

Report every unexpected top-level installed skill entry in the read-only diagnostic.

## Grounded Facts

- The required-file loop checks the five known paths, while the extra-entry loop uses a visible-only wildcard and a substring comparison (`adapters/rcstack.sh:452`, `adapters/rcstack.sh:459`).
- Adding a hidden sixth entry left doctor reporting exactly five skills and eight successful checks.

## Constraints

DEC-002 and the installed CLI diagnostic contract require exactly five top-level skill entries. Diagnosis must stay read-only.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Enumerate hidden as well as visible installed skill entries and compare whole filenames against the allowed roster in doctor. A visible-only wildcard misses hidden entries. Substring tests can also accept an unrelated multiword name.
