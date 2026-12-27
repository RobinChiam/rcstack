# Research brief for preserve literal repository names in the release url

## Goal

An accepted repository name containing a template marker can silently change during rendering.

## Grounded Facts

- The renderer at adapters/build-release.sh:236–240 substitutes markers inside previously inserted values.
- The independent reproduction used disposable local inputs and a separate control.

## Constraints

Retain the documented command outputs, offline operation and the existing repository boundaries.

## Open Questions

Approve literal round-trip handling for otherwise valid repository names containing template tokens?

## Recommended Approach

Replace template fields in one pass over the original template and verify the rendered URL before publication. Leaving the current behavior in place preserves the reproduced inconsistency.
