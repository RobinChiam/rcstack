# Research brief for keep the checked release destination stable

## Goal

A directory link changed between preflight and publication. Both generated assets appeared inside a synthetic source even though the same static destination was refused.

## Grounded Facts

- The relevant logic is in `adapters/build-release.sh:122`. A directory link changed between preflight and publication. Both generated assets appeared inside a synthetic source even though the same static destination was refused.
- The source-race fixture reproduced this behavior on the audit base. Changing the directory alias after the build begins must not move either generated asset into source.

## Constraints

DEC-023 binds release assets to the tagged source and its verified digest. The builder must keep generated files outside the source.

## Open Questions

Permit stable directory aliases, or require a physical output directory with no alias components?

## Recommended Approach

Resolve the destination once, verify the same directory identity before publishing and keep all output operations anchored to the checked location. Fail on an observed change. Reusing a mutable path by name can redirect writes after the original safety check.
