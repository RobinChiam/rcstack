# Research brief for recognize displaced versions in reviewer checks

## Goal

Moving a version across a single model word permitted self-review in a profile.

## Grounded Facts

- scripts/verify.mjs:312,933 requires two words for moved versions. The two-word control rejected correctly.
- Moving a version across a single model word permitted self-review in a profile.

## Constraints

Preserve prior supported inputs, the source boundary and the deterministic verification contract.

## Open Questions

Should a moved version be treated as an alias for every one-word model across all consumers?

## Recommended Approach

Reject a reviewer with the same complete name and ordered version tokens even when only one name token is present. Retaining the current interpretation leaves the observed discrepancy unresolved.
