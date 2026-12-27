# Research brief for reject invalid command encoding before admission

## Goal

Invalid UTF-8 in the verification command was replaced during decoding and the altered receipt was admitted.

## Grounded Facts

- scripts/rc-receipt.mjs:945 decodes the evidence before the parser sees it.
- Invalid UTF-8 in the verification command was replaced during decoding and the altered receipt was admitted.

## Constraints

Preserve prior supported inputs, the source boundary and the deterministic verification contract.

## Open Questions

Approve strict UTF-8 validation in all receipt consumers, including gate and state?

## Recommended Approach

Require lossless UTF-8 decoding of receipt input from files and stdin. Preserve valid explicitly encoded replacement characters. Retaining the current interpretation leaves the observed discrepancy unresolved.
