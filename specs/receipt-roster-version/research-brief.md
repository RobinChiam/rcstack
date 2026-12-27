# Research brief for compare explicit version components when matching authors

## Goal

Two different multi-component version names were treated as the same author, admitting inconsistent audit evidence at A3.

## Grounded Facts

- scripts/rc-receipt.mjs:103–108,588–596 accepts flattened digit equality for a positive match.
- Two different multi-component version names were treated as the same author, admitting inconsistent audit evidence at A3.

## Constraints

Preserve prior supported inputs, the source boundary and the deterministic verification contract.

## Open Questions

Should compact aliases be accepted for positive author proof when they could refer to more than one version?

## Recommended Approach

Check explicit version boundaries for positive author matches while keeping uncertainty conservative for reviewer exclusions. Retaining the current interpretation leaves the observed discrepancy unresolved.
