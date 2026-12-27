# Research brief for validate schema keyword types and resolved targets

## Goal

A string in place of a boolean uniqueness rule silently permitted duplicates. A reference into an unchecked annotation reached an unsupported rule.

## Grounded Facts

- The relevant operation is in `scripts/verify.mjs:616`. A string in place of a boolean uniqueness rule silently permitted duplicates. A reference into an unchecked annotation reached an unsupported rule.
- The weak-keyword and ref-keyword fixture reproduced the behavior on the audit base. A nonboolean uniqueness keyword and any reachable unsupported assertion cause an actionable error.

## Constraints

DEC-007 requires every asserted schema keyword to be enforced or rejected.

## Open Questions

Should indirect references into annotations be rejected outright or supported after validation?

## Recommended Approach

Validate assertion types and traverse the actual targets of supported local references. Detect cycles explicitly and keep annotations inert unless referenced as schemas. Checking only keyword names on ordinary schema branches leaves malformed and indirectly referenced assertions unchecked.
