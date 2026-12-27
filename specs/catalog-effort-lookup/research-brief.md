# Investigation of keep catalog identity with an extra effort suffix

## Goal

Keep catalog identity with an extra effort suffix.

## Grounded Facts

- The lookup combines two comparators (scripts/rc-cli.mjs:137).
- Exact 2081 and 7 Max labels selected their independent reviewers. With an extra high token the fallback pointed to the builder.

## Constraints

Preserve the current documented command interface and the source, runtime and target boundaries. All tests use disposable data.

## Open Questions

The full suite exercises activation. The operator must separately authorize those fixture operations before the full gate can run.

## Recommended Approach

Compare recognized trailing effort variants to complete catalog labels in static lookup, including exclusive roles and reviewer conflicts. Retain ambiguity rejection. Removing every effort word before checking for a match can lose part of a catalog name.
