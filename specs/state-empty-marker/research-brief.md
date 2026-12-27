# Research brief for preserve literal text that matches the empty-section marker

## Goal

A literal _None._ as goal or next step round-tripped as an empty string.

## Grounded Facts

- The relevant operation is in `scripts/rc-state.mjs:503`. A literal _None._ as goal or next step round-tripped as an empty string.
- The placeholder fixture reproduced the behavior on the audit base. A literal marker round-trips or returns a usage error before mutation.

## Constraints

The active state fields in §4.8 must preserve supplied task text.

## Open Questions

Prefer rejecting this exact literal or introducing a reversible escape with compatibility tests?

## Recommended Approach

Reserve or escape the empty-section marker at the input boundary. Keep the reader compatible with prior empty sections. Mapping arbitrary input directly to a reserved marker loses text on the next read.
