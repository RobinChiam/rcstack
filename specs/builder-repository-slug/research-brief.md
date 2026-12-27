# Research brief for reject dot segments in release repository names

## Goal

The builder accepted an owner and repository containing a parent component, generating a URL that no longer identifies the specified repository.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:80`. The builder accepted an owner and repository containing a parent component, generating a URL that no longer identifies the specified repository.
- The repo fixture reproduced this behavior on the audit base. Reject dot or parent owner and repository components without generating a package.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Apply the same component validation to offline update metadata checks as to the builder?

## Recommended Approach

Validate the owner and repository components individually and exclude the dot and parent pseudo-components before constructing release URLs. Matching only the character alphabet permits path segments that change meaning under URL normalization.
