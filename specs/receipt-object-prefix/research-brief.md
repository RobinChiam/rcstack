# Research brief for require a real commit object or unique commit prefix

## Goal

A hexadecimal branch name without a matching object prefix substituted for an unrelated commit ID.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:619`. A hexadecimal branch name without a matching object prefix substituted for an unrelated commit ID.
- The hex-ref fixture reproduced the behavior on the audit base. A branch named after a nonexistent object prefix cannot stand in for either endpoint of an otherwise valid receipt.

## Constraints

The receipt contract requires Git commit identifiers. DEC-053 binds audit metadata to resolved IDs.

## Open Questions

Should valid abbreviated IDs remain supported when a same-named ref exists?

## Recommended Approach

Resolve only a unique matching commit object prefix or full ID. Verify the supplied prefix against the resolved object, reject ambiguous ref collisions and preserve repository hash width. Generic revision lookup also accepts branches and other references whose names resemble abbreviations.
