# Research brief for detect independent-review conflicts across provider labels

## Goal

The same underlying versioned model identified by two different provider prefixes qualified as its own reviewer at A3.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:114`. The same underlying versioned model identified by two different provider prefixes qualified as its own reviewer at A3.
- The identity fixture reproduced the behavior on the audit base. A single canonical name matched by two qualified labels must not earn an independent review from those labels.

## Constraints

DEC-006, DEC-056 and DEC-057 require conservative conflict detection without merging genuinely distinct contributors.

## Open Questions

Which provider prefixes are authoritative for static comparison when no live catalog is available?

## Recommended Approach

Use known provider-qualified model identities or a conservative qualified-suffix conflict test for reviewer eligibility. Retain normalized equality alone when accumulating the contributor roster. Treating all shared suffixes as identical authors collapses real coauthors and violates DEC-057.
