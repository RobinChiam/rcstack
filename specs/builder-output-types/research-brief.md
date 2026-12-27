# Research brief for refuse directory destinations for release assets

## Goal

Both advertised asset names could be directories. The builder reported success while placing hidden files inside them, including inside a synthetic source through a directory link.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:264`. Both advertised asset names could be directories. The builder reported success while placing hidden files inside them, including inside a synthetic source through a directory link.
- The names and directory-link fixture reproduced this behavior on the audit base. Regular and linked directories at either advertised filename must fail without hidden files appearing there.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Should an existing nonregular output always block both assets before publication?

## Recommended Approach

Preflight both output leaves without following links, reject unsupported types and ensure the final destination is treated as a file path. Recheck at publication. A normal move into a directory can succeed while leaving the advertised asset path unusable.
