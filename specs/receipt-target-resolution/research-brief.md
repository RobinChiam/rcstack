# Research brief for resolve the actual git checkout named by the operator

## Goal

A path with a linked directory followed by a parent step selected a different clean sibling from the dirty checkout that Git opened for the supplied path.

## Grounded Facts

- The relevant operation is in `scripts/rc-receipt.mjs:951`. A path with a linked directory followed by a parent step selected a different clean sibling from the dirty checkout that Git opened for the supplied path.
- The repo-link-parent fixture reproduced the behavior on the audit base. Gate and direct admission must reject when the physical target is dirty, even if a lexical sibling at the same commit is clean.

## Constraints

DEC-008 binds admission to the selected Git checkout.

## Open Questions

Accept paths containing ordinary directory aliases when physical resolution succeeds, or reject any parent step following an alias?

## Recommended Approach

Resolve the target with physical filesystem semantics before constructing normalized paths, or reject an ambiguous spelling. Use the same identity for Git, audit roots and the CLI final checks. Normalizing dot segments before filesystem resolution can prove coverage of a different checkout.
