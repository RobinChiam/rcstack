# Research brief for require exact path identity for the complete receipt diff

## Goal

Different Git filename byte sequences became the same Unicode string. A one-path receipt covered a two-path diff and passed a one-path allowlist.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:640`. Different Git filename byte sequences became the same Unicode string. A one-path receipt covered a two-path diff and passed a one-path allowlist.
- The lossy-name fixture reproduced the behavior on the audit base. Reject an invalid byte by itself and alongside a valid filename containing the replacement character.

## Constraints

DEC-008 requires the exact filenames and complete scope.

## Open Questions

May the UTF-8 receipt interface fail closed on unrepresentable Git filenames rather than add a new path encoding?

## Recommended Approach

Decode the NUL-delimited Git diff without replacement. Reject unrepresentable byte strings before set construction, with a clear path-encoding diagnostic. Preserve valid Unicode literally. Deduplicating after lossy conversion can hide a changed path.
