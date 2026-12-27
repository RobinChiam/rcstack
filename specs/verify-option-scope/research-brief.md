# Research brief for reject unused and empty verifier arguments

## Goal

An unused schema argument, a valued short help switch and an empty explicit root all returned success.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:1986`. An unused schema argument, a valued short help switch and an empty explicit root all returned success.
- The cli fixture reproduced the behavior on the audit base. Malformed option combinations exit nonzero without reporting a verification pass.

## Constraints

The verifier usage contract assigns schemas to profile validation and requires usable path arguments.

## Open Questions

Approve strict usage failures for orphan schema arguments and empty roots?

## Recommended Approach

Reject mode-incompatible, malformed or explicitly empty inputs before selecting a path. Preserve valid profile, specs and repository modes. Ignoring a supplied path can validate the wrong checkout or silently omit a requested schema.
