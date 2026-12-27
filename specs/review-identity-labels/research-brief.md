# Research brief for exclude opaque identifiers and numbered placeholders from reviewer evidence

## Goal

A synthetic UUID or an unknown label with a numeric suffix passed as a versioned reviewer.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:129`. A synthetic UUID or an unknown label with a numeric suffix passed as a versioned reviewer.
- The uuid fixture reproduced the behavior on the audit base. Reject numbered placeholders, empty identities and bare UUIDs before any new credit or state write.

## Constraints

DEC-056 requires versioned model identities. The state and evidence contracts exclude provider connection identifiers.

## Open Questions

Which legacy labels need explicit compatibility treatment for already committed state?

## Recommended Approach

Check opaque IDs and the meaningful label after stripping effort and version metadata. Reject known placeholders even if digits were appended. Apply the same admission rule to reviewer and contributors. The presence of both letters and digits alone does not establish a meaningful model name.
